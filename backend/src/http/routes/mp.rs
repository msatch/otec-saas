//! Mercado Pago hosted recurring subscriptions. Notifications only schedule authenticated reads.
use super::*;
use crate::domain::{
    billing::{uf_to_clp, verify_mercado_pago_signature, PlanTier},
    entities::CreateCheckoutInput,
};
use axum::extract::Query;
use chrono::{DateTime, Utc};
use sqlx::PgPool;
use std::collections::HashMap;
use uuid::Uuid;

fn db(_: sqlx::Error) -> ApiError {
    ApiError::Unavailable
}
fn client(
    s: &AppState,
    path: &str,
    method: reqwest::Method,
) -> Result<reqwest::RequestBuilder, ApiError> {
    let cfg = &s.config;
    if cfg.mercado_pago_access_token.trim().is_empty()
        || cfg.mercado_pago_webhook_secret.trim().is_empty()
    {
        return Err(ApiError::Unavailable);
    }
    Ok(reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(6))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| ApiError::Unavailable)?
        .request(method, format!("https://api.mercadopago.com/{path}"))
        .bearer_auth(&cfg.mercado_pago_access_token))
}
async fn get_mp(s: &AppState, path: &str) -> Result<Value, ApiError> {
    client(s, path, reqwest::Method::GET)?
        .send()
        .await
        .and_then(|r| r.error_for_status())
        .map_err(|_| ApiError::Unavailable)?
        .json()
        .await
        .map_err(|_| ApiError::Unavailable)
}
fn id(v: &Value) -> Result<String, ApiError> {
    let a = v
        .as_str()
        .map(str::to_owned)
        .or_else(|| v.as_u64().map(|n| n.to_string()))
        .ok_or(ApiError::Unavailable)?;
    if a.is_empty()
        || a.len() > 128
        || !a
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
    {
        return Err(ApiError::Unavailable);
    }
    Ok(a)
}
fn date(v: &Value) -> Result<DateTime<Utc>, ApiError> {
    v.as_str()
        .and_then(|x| x.parse().ok())
        .ok_or(ApiError::Unavailable)
}
fn check_amount(v: &Value, expected: i32) -> Result<(), ApiError> {
    let a = &v["transaction_amount"];
    if v["currency_id"] != "CLP"
        || a.as_f64().or_else(|| a.as_str()?.parse().ok()) != Some(expected as f64)
    {
        return Err(ApiError::Conflict("Monto o moneda incorrectos".into()));
    }
    Ok(())
}
async fn checkout(
    State(s): Shared,
    Tenant(ctx): Tenant,
    Json(input): Json<CreateCheckoutInput>,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    if !ctx.can_manage_organization() {
        return Err(ApiError::Forbidden);
    }
    let tier = PlanTier::parse(&input.plan)
        .filter(|t| matches!(t, PlanTier::Base | PlanTier::Pro))
        .ok_or(ApiError::Forbidden)?;
    if input.provider != "mercado_pago" {
        return Err(ApiError::Forbidden);
    }
    let cfg = &s.config;
    let req = client(&s, "preapproval", reqwest::Method::POST)?;
    let k = Uuid::new_v4();
    let amount = uf_to_clp(tier.price_uf(), cfg.billing_uf_clp_rate);
    let mail =
        sqlx::query_scalar::<_, Option<String>>("select platform.reserve($1,$2,$3,$4,$5,$6)")
            .bind(ctx.organization_id)
            .bind(ctx.user_id)
            .bind(k)
            .bind(tier.as_str())
            .bind(amount)
            .bind(cfg.billing_uf_clp_rate)
            .fetch_one(&s.pool)
            .await
            .map_err(|e| {
                if e.as_database_error()
                    .is_some_and(|x| x.is_unique_violation())
                {
                    ApiError::Conflict("Ya existe una suscripción o solicitud en curso.".into())
                } else {
                    db(e)
                }
            })?
            .ok_or_else(|| ApiError::Validation("Completa los datos de facturación.".into()))?;
    let res=req.header("X-Idempotency-Key",k.to_string()).json(&json!({
 "reason":format!("OTEC Al Día • {}",tier.display_name()),"external_reference":k,"payer_email":mail,
 "auto_recurring":{"frequency":1,"frequency_type":"months","transaction_amount":amount,"currency_id":"CLP"},
 "back_url":format!("{}/suscripcion?checkout=pending",cfg.public_base_url.trim_end_matches('/')),"status":"pending"
 })).send().await.map_err(|_|ApiError::Unavailable)?;
    if matches!(res.status().as_u16(), 400 | 401 | 403 | 422) {
        sqlx::query("select platform.attach($1,null,null)")
            .bind(k)
            .execute(&s.pool)
            .await
            .map_err(db)?;
        return Err(ApiError::Validation(
            "Mercado Pago rechazó la solicitud. Revisa los datos de facturación.".into(),
        ));
    }
    let v: Value = res
        .error_for_status()
        .map_err(|_| ApiError::Unavailable)?
        .json()
        .await
        .map_err(|_| ApiError::Unavailable)?;
    let p = id(&v["id"])?;
    let link = v["init_point"]
        .as_str()
        .filter(|x| {
            x.starts_with("https://www.mercadopago.cl/")
                || x.starts_with("https://www.mercadopago.com/")
        })
        .ok_or(ApiError::Unavailable)?;
    sqlx::query("select platform.attach($1,$2,$3)")
        .bind(k)
        .bind(p)
        .bind(link)
        .execute(&s.pool)
        .await
        .map_err(db)?;
    Ok((
        StatusCode::CREATED,
        Json(
            json!({"data":{"checkout_id":k,"plan":tier.as_str(),"amount_uf":tier.price_uf(),"amount_clp":amount,"provider":"mercado_pago","checkout_url":link}}),
        ),
    ))
}
async fn enqueue(pool: &PgPool, t: &str, r: &str) -> Result<(), ApiError> {
    sqlx::query("select platform.enqueue($1,$2)")
        .bind(t)
        .bind(r)
        .execute(pool)
        .await
        .map_err(db)?;
    Ok(())
}
async fn webhook(
    State(s): Shared,
    headers: axum::http::HeaderMap,
    Query(q): Query<HashMap<String, String>>,
    Json(body): Json<Value>,
) -> Result<StatusCode, ApiError> {
    let h = |key: &str| headers.get(key).and_then(|x| x.to_str().ok());
    let r = q
        .get("data.id")
        .ok_or(ApiError::InvalidWebhookSignature)?
        .to_ascii_lowercase();
    if !verify_mercado_pago_signature(
        &s.config.mercado_pago_webhook_secret,
        h("x-signature"),
        h("x-request-id"),
        &r,
    ) || id(&body["data"]["id"])?.to_ascii_lowercase() != r
    {
        return Err(ApiError::InvalidWebhookSignature);
    }
    if let Some(t @ ("payment" | "subscription_preapproval" | "subscription_authorized_payment")) =
        body["type"].as_str()
    {
        enqueue(&s.pool, t, &r).await?
    }
    Ok(StatusCode::OK)
}
async fn search(s: &AppState, filter: &str) -> Result<(), ApiError> {
    let mut offset = 0;
    loop {
        let v = get_mp(
            s,
            &format!("authorized_payments/search?{filter}&limit=50&offset={offset}"),
        )
        .await?;
        let rows = v["results"].as_array().ok_or(ApiError::Unavailable)?;
        for x in rows {
            enqueue(&s.pool, "subscription_authorized_payment", &id(&x["id"])?).await?
        }
        offset += rows.len();
        if rows.is_empty() || offset >= v["paging"]["total"].as_u64().unwrap_or(0) as usize {
            break;
        }
    }
    Ok(())
}
async fn process(s: &AppState, t: &str, r: &str) -> Result<(), ApiError> {
    if t == "dte.approved" {
        return document(s, r).await;
    }
    if t == "payment" {
        return search(s, &format!("payment_id={r}")).await;
    }
    let sub = t == "subscription_preapproval";
    let path = if sub {
        "preapproval"
    } else {
        "authorized_payments"
    };
    let v = get_mp(s, &format!("{path}/{r}")).await?;
    if id(&v["id"])? != r {
        return Err(ApiError::Unavailable);
    }
    let p = if sub {
        r.to_string()
    } else {
        id(&v["preapproval_id"])?
    };
    let Some((k, a)) = sqlx::query_as::<_, (Uuid, i32)>("select * from platform.contract($1)")
        .bind(&p)
        .fetch_optional(&s.pool)
        .await
        .map_err(db)?
    else {
        return Ok(());
    };
    if sub {
        if v["external_reference"] != k.to_string() {
            return Err(ApiError::Forbidden);
        }
        check_amount(&v["auto_recurring"], a)?;
        sqlx::query("select platform.sync($1,$2,$3,$4)")
            .bind(&p)
            .bind(id(&v["status"])?)
            .bind(date(&v["next_payment_date"]).ok())
            .bind(date(&v["last_modified"])?)
            .execute(&s.pool)
            .await
            .map_err(db)?;
        return search(s, &format!("preapproval_id={p}")).await;
    }
    check_amount(&v, a)?;
    let mut status = id(&v["status"])?;
    let mut modified = date(&v["last_modified"]).or_else(|_| date(&v["date_created"]))?;
    let mut paid = None;
    let mut detail = None;
    let mut refunded = 0;
    let payment = id(&v["payment"]["id"]).ok().filter(|p| p != "0");
    if let Some(ref pid) = payment {
        let pay = get_mp(s, &format!("v1/payments/{pid}")).await?;
        if id(&pay["id"])? != *pid {
            return Err(ApiError::Forbidden);
        }
        check_amount(&pay, a)?;
        status = id(&pay["status"])?;
        detail = pay["status_detail"].as_str().map(str::to_owned);
        refunded = pay["transaction_amount_refunded"]
            .as_f64()
            .unwrap_or(0.0)
            .round() as i32;
        if refunded >= a {
            status = "refunded".into();
        }
        modified = modified.max(date(&pay["date_last_updated"])?);
        paid = date(&pay["date_approved"]).ok();
    } else if status == "approved" {
        return Err(ApiError::Unavailable);
    }
    sqlx::query("select platform.record_charge($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)")
        .bind(p)
        .bind(r)
        .bind(payment)
        .bind(status)
        .bind(a)
        .bind(date(&v["debit_date"])?)
        .bind(paid)
        .bind(modified)
        .bind(v["retry_attempt"].as_i64().unwrap_or(0) as i32)
        .bind(detail)
        .bind(refunded)
        .execute(&s.pool)
        .await
        .map_err(db)?;
    Ok(())
}
pub async fn run(s: &AppState) -> Result<(), ApiError> {
    let started = std::time::Instant::now();
    for _ in 0..10 {
        if started.elapsed().as_secs() >= 14 {
            break;
        }
        let Some((t, r, g)) =
            sqlx::query_as::<_, (String, String, i64)>("select * from platform.lease()")
                .fetch_optional(&s.pool)
                .await
                .map_err(db)?
        else {
            break;
        };
        if tokio::time::timeout(std::time::Duration::from_secs(12), process(s, &t, &r))
            .await
            .is_ok_and(|x| x.is_ok())
        {
            sqlx::query("select platform.finish($1,$2,$3)")
                .bind(t)
                .bind(r)
                .bind(g)
                .execute(&s.pool)
                .await
                .map_err(db)?;
        } else {
            tracing::warn!(topic = t, "Mercado Pago reconciliation deferred")
        }
    }
    Ok(())
}
pub fn router() -> Router<Arc<AppState>> {
    Router::new()
        .route("/api/v1/billing/checkout", post(checkout))
        .route("/api/v1/billing/cancel", post(cancel))
        .route("/api/public/webhooks/mercado-pago", post(webhook))
}

#[derive(Deserialize)]
struct Bsale {
    token: String,
    document_type: i32,
    office: i32,
    payment_type: i32,
    base: i32,
    pro: i32,
    tax_id: i32,
    tax_percent: f64,
}
async fn document(s: &AppState, r: &str) -> Result<(), ApiError> {
    let b: Bsale = serde_json::from_str(&s.config.bsale).map_err(|_| ApiError::Unavailable)?;
    if b.token.is_empty() || !(0.0..=100.0).contains(&b.tax_percent) {
        return Err(ApiError::Unavailable);
    }
    let raw = sqlx::query_scalar::<_, Option<String>>("select platform.claim_document($1)")
        .bind(r)
        .fetch_one(&s.pool)
        .await
        .map_err(db)?
        .ok_or(ApiError::Unavailable)?;
    let v: Value = serde_json::from_str(&raw).map_err(|_| ApiError::Unavailable)?;
    let amount = v["amount"].as_f64().ok_or(ApiError::Unavailable)?;
    let payload = json!({"documentTypeId":b.document_type,"officeId":b.office,"emissionDate":v["date"],"expirationDate":v["date"],
 "declareSii":1,"sendEmail":1,"salesId":format!("otec-mp-{r}"),"client":v["client"],
 "details":[{"variantId":if v["plan"]=="base"{b.base}else{b.pro},"netUnitValue":amount/(1.0+b.tax_percent/100.0),"quantity":1,"taxId":format!("[{}]",b.tax_id),"discount":0}],
 "payments":[{"paymentTypeId":b.payment_type,"amount":v["amount"],"recordDate":v["date"]}]});
    let result: Value = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| ApiError::Unavailable)?
        .post("https://api.bsale.io/v1/documents.json")
        .timeout(std::time::Duration::from_secs(10))
        .header("access_token", b.token)
        .json(&payload)
        .send()
        .await
        .and_then(|res| res.error_for_status())
        .map_err(|_| ApiError::Unavailable)?
        .json()
        .await
        .map_err(|_| ApiError::Unavailable)?;
    sqlx::query("select platform.document_sent($1,$2,$3)")
        .bind(r)
        .bind(id(&result["id"])?)
        .bind(id(&result["number"])?)
        .execute(&s.pool)
        .await
        .map_err(db)?;
    Ok(())
}

async fn cancel(
    State(s): Shared,
    Tenant(ctx): Tenant,
    Json(input): Json<Value>,
) -> Result<Json<Value>, ApiError> {
    if !ctx.can_manage_organization() {
        return Err(ApiError::Forbidden);
    }
    let info = summary(&s, ctx.organization_id).await?;
    let p = id(&info["provider_id"])?;
    if input["provider_id"] != p {
        return Err(ApiError::Forbidden);
    }
    let res = client(&s, &format!("preapproval/{p}"), reqwest::Method::PUT)?
        .json(&json!({"status":"cancelled"}))
        .send()
        .await
        .map_err(|_| ApiError::Unavailable)?;
    if !res.status().is_success() {
        return Err(ApiError::Unavailable);
    }
    enqueue(&s.pool, "subscription_preapproval", &p).await?;
    Ok(Json(json!({"data":true})))
}
pub async fn summary(s: &AppState, o: Uuid) -> Result<Value, ApiError> {
    let info = sqlx::query_scalar::<_, Option<String>>("select platform.summary($1)")
        .bind(o)
        .fetch_one(&s.pool)
        .await
        .map_err(db)?;
    serde_json::from_str(info.as_deref().unwrap_or("null")).map_err(|_| ApiError::Internal)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn verifies_chilean_recurring_amount() {
        assert!(check_amount(
            &json!({"currency_id":"CLP","transaction_amount":"60000.00"}),
            60000
        )
        .is_ok());
        for v in [
            json!({"currency_id":"USD","transaction_amount":60000}),
            json!({"currency_id":"CLP","transaction_amount":1}),
            json!({}),
        ] {
            assert!(check_amount(&v, 60000).is_err());
        }
    }
    #[test]
    fn event_resource_is_one_identifier() {
        assert_eq!(id(&json!(1234)).unwrap(), "1234");
        assert!(id(&json!("abc/xyz")).is_err());
        assert!(id(&Value::Null).is_err());
    }
}
