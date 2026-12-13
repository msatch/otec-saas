use super::*;
use crate::{adapters::dynamodb::hash_token, http::middleware::AuthenticatedUser};
use webauthn_rs::prelude::*;
fn unavailable(_: sqlx::Error) -> ApiError {
    ApiError::Unavailable
}
fn denied<T>(_: T) -> ApiError {
    ApiError::Forbidden
}

async fn panel(
    State(s): Shared,
    user: AuthenticatedUser,
    Json(input): Json<Value>,
) -> Result<Json<Value>, ApiError> {
    let db = s.control.as_ref().ok_or(ApiError::Forbidden)?;
    let uid = user.user_id;
    let sid = sqlx::query_scalar::<_, Option<Uuid>>("select control.session_for($1,$2)")
        .bind(uid)
        .bind(user.jti)
        .fetch_one(db)
        .await
        .map_err(unavailable)?
        .ok_or(ApiError::Forbidden)?;
    let origin = Url::parse(&s.config.public_base_url).map_err(denied)?;
    let wa = WebauthnBuilder::new(origin.host_str().ok_or(ApiError::Forbidden)?, &origin)
        .map_err(denied)?
        .build()
        .map_err(denied)?;
    let mut tx = db.begin().await.map_err(unavailable)?;
    let (key,challenge,verified)=sqlx::query_as::<_,(Option<String>,Option<String>,bool)>("select credential,case when session_id=$2 and deadline>now() then challenge end,coalesce(session_id=$2 and verified_until>now(),false) from control.operators where uid=$1 for update").bind(uid).bind(sid).fetch_one(&mut *tx).await.map_err(unavailable)?;
    let action = input["action"].as_str().unwrap_or("list");
    let data = if action == "challenge" {
        let (opts, state) = if let Some(key) = key {
            let pass: Passkey = serde_json::from_str(&key).map_err(denied)?;
            let (opts, state) = wa.start_passkey_authentication(&[pass]).map_err(denied)?;
            (json!(opts), json!(state))
        } else {
            let code = input["code"]
                .as_str()
                .filter(|x| x.len() >= 32)
                .ok_or(ApiError::Forbidden)?;
            if !sqlx::query_scalar::<_, bool>(
                "select coalesce(enrollment_hash=$2,false) from control.operators where uid=$1",
            )
            .bind(uid)
            .bind(hash_token(code))
            .fetch_one(&mut *tx)
            .await
            .map_err(unavailable)?
            {
                return Err(ApiError::Forbidden);
            }
            let (opts, state) = wa
                .start_passkey_registration(uid, "Administrador", "OTEC Al Día", None)
                .map_err(denied)?;
            (json!(opts), json!(state))
        };
        sqlx::query("update control.operators set challenge=$2,session_id=$3,deadline=now()+interval '3 minutes',verified_until=null where uid=$1").bind(uid).bind(state.to_string()).bind(sid).execute(&mut *tx).await.map_err(unavailable)?;
        opts
    } else if action == "verify" {
        let state = challenge.ok_or(ApiError::Forbidden)?;
        let reply = input["credential"].clone();
        let pass = if let Some(key) = key {
            let mut pass: Passkey = serde_json::from_str(&key).map_err(denied)?;
            let result = wa
                .finish_passkey_authentication(
                    &serde_json::from_value(reply).map_err(denied)?,
                    &serde_json::from_str(&state).map_err(denied)?,
                )
                .map_err(denied)?;
            pass.update_credential(&result);
            pass
        } else {
            wa.finish_passkey_registration(
                &serde_json::from_value(reply).map_err(denied)?,
                &serde_json::from_str(&state).map_err(denied)?,
            )
            .map_err(denied)?
        };
        sqlx::query("update control.operators set credential=$2,challenge=null,enrollment_hash=null,verified_until=now()+interval '5 minutes' where uid=$1").bind(uid).bind(json!(pass).to_string()).execute(&mut *tx).await.map_err(unavailable)?;
        json!(true)
    } else {
        if !verified {
            return Err(ApiError::Forbidden);
        }
        if action != "list" {
            let target: Uuid = serde_json::from_value(input["id"].clone()).map_err(denied)?;
            sqlx::query("select control.manage($1,$2,$3,$4)")
                .bind(uid)
                .bind(target)
                .bind(action)
                .bind(input["reason"].as_str().ok_or(ApiError::Forbidden)?)
                .execute(&mut *tx)
                .await
                .map_err(denied)?;
        }
        let result = sqlx::query_scalar::<_, String>("select control.dashboard($1,$2,$3,$4)")
            .bind(uid)
            .bind(input["section"].as_str().unwrap_or("users"))
            .bind(input["q"].as_str().unwrap_or(""))
            .bind(input["offset"].as_u64().unwrap_or(0).min(1000000) as i32)
            .fetch_one(&mut *tx)
            .await
            .map_err(unavailable)?;
        serde_json::from_str(&result).map_err(denied)?
    };
    tx.commit().await.map_err(unavailable)?;
    Ok(Json(json!({"data":data})))
}
pub fn router() -> Router<Arc<AppState>> {
    Router::new().route("/api/v1/platform/admin", post(panel))
}
