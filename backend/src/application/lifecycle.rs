//! Transactional email. Persist the attempt before calling SES. Never retry an ambiguous send.
use crate::app::AppState;
use aws_sdk_sesv2::types::{Body, Content, Destination, EmailContent, Message, MessageTag};
use serde_json::Value;
use uuid::Uuid;

fn template(kind: &str) -> Option<(&'static str, &'static str, &'static str)> {
    Some(match kind{
        "welcome" => (
            "Te damos la bienvenida a DOCOTEC",
            "Elige si administras un OTEC, trabajas en un equipo o asesoras a varios clientes. Usa tu misma cuenta para todos.",
            "/mis-otecs",
        ),
        "setup" => (
            "Tu OTEC ya está registrado",
            "Completa los datos del OTEC, revisa la Lista Maestra y registra tu primer curso. Puedes revisar las brechas desde el panel.",
            "/mis-otecs",
        ),
        "invite" => (
            "Invitación a un OTEC",
            "Ingresa con la cuenta Google que recibió este correo. Revisa el nombre del OTEC y el rol antes de aceptar. La invitación dura siete días.",
            "/mis-otecs",
        ),
        "inactive" => (
            "¿Necesitas ayuda para comenzar?",
            "Empieza con un documento de la Lista Maestra o registra un curso. El panel te mostrará la primera brecha que puedes resolver.",
            "/mis-otecs",
        ),
        "trial7" => (
            "Revisa el avance de tu prueba",
            "Consulta el Semáforo NCh 2728 para ver qué evidencias faltan y planificar la próxima semana.",
            "/mis-otecs",
        ),
        "trial12" => (
            "Tu prueba está por terminar",
            "Revisa los planes de tu OTEC en Suscripción para seguir registrando evidencias.",
            "/mis-otecs",
        ),
        "paid" => (
            "Pago confirmado",
            "Registramos el pago de tu suscripción. Consulta la cuota y el folio en Suscripción. El documento tributario se envía por separado.",
            "/mis-otecs",
        ),
        "failed" => (
            "Cobro rechazado",
            "Revisa el medio de pago en Mercado Pago y el estado de la cuota en Suscripción antes de volver a contratar.",
            "/mis-otecs",
        ),
        "grace" => (
            "El período de gracia está por terminar",
            "Regulariza el pago para mantener la edición de registros. Al vencer el plazo, el acceso operativo será de solo lectura.",
            "/mis-otecs",
        ),
        "cancelled" => (
            "Renovación cancelada",
            "Se detuvieron los cobros automáticos. Conservas acceso durante el período pagado.",
            "/mis-otecs",
        ),
        "audit" => (
            "Se acerca tu Auditoría de Seguimiento",
            "Revisa las brechas del Semáforo, los documentos pendientes y las acciones correctivas antes de preparar la Sala de Auditoría.",
            "/mis-otecs",
        ),
 _=>return None
 })
}
async fn update(s: &AppState, i: Uuid, p: Option<&str>, state: &str) -> Result<(), sqlx::Error> {
    sqlx::query("select platform.delivery($1,$2,$3)")
        .bind(i)
        .bind(p)
        .bind(state)
        .execute(&s.pool)
        .await?;
    Ok(())
}

pub async fn feedback(s: &AppState, records: &[Value]) -> Result<(), lambda_http::Error> {
    let arn = std::env::var("MAIL_TOPIC")?;
    for event in records {
        let sns = &event["Sns"];
        if sns["TopicArn"] != arn {
            return Err("Unexpected notification source".into());
        }
        let data: Value =
            serde_json::from_str(sns["Message"].as_str().ok_or("Missing SES event")?)?;
        let status = match data["eventType"].as_str() {
            Some("Delivery") => "delivered",
            Some("Bounce") => "bounced",
            Some("Complaint") => "complaint",
            Some("Reject") => "rejected",
            _ => continue,
        };
        if let (Some(tag), Some(p)) = (
            data["mail"]["tags"]["notice"][0].as_str(),
            data["mail"]["messageId"].as_str(),
        ) {
            update(s, Uuid::parse_str(tag)?, Some(p), status).await?;
        }
    }
    Ok(())
}

pub async fn drain(s: &AppState) -> Result<(), lambda_http::Error> {
    sqlx::query("select platform.schedule_mail()")
        .execute(&s.pool)
        .await?;
    if sqlx::query_scalar::<_, bool>("select platform.queue_overdue()")
        .fetch_one(&s.pool)
        .await?
    {
        tracing::warn!("lifecycle_queue_overdue");
    }
    let Ok(from) = std::env::var("MAIL_FROM") else {
        return Ok(());
    };
    let account = s.ses.get_account().send().await?;
    if !mail_enabled(
        account.production_access_enabled(),
        account.sending_enabled(),
    ) {
        tracing::warn!("SES customer sending paused");
        return Ok(());
    }
    let base = s.config.public_base_url.trim_end_matches('/');
    if !base.starts_with("https://") {
        return Err("Configure HTTPS origin before enabling mail".into());
    }
    let set = std::env::var("MAIL_SET")?;
    let start = std::time::Instant::now();
    for _ in 0..20 {
        if start.elapsed().as_secs() > 18 {
            break;
        }
        let Some((id, kind, to, org, date, tenant, owner)) =
            sqlx::query_as::<
                _,
                (
                    Uuid,
                    String,
                    String,
                    Option<String>,
                    Option<String>,
                    Option<Uuid>,
                    Option<Uuid>,
                ),
            >("select * from platform.take_mail()")
            .fetch_optional(&s.pool)
            .await?
        else {
            break;
        };
        let (title, body, path) = template(&kind).ok_or("unknown email template")?;
        let deadline = date
            .filter(|_| {
                matches!(
                    kind.as_str(),
                    "paid" | "cancelled" | "trial7" | "trial12" | "audit" | "grace"
                )
            })
            .map(|d| {
                format!(
                    "\n{}: {d}",
                    if kind == "audit" {
                        "Fecha de auditoría"
                    } else {
                        "Fecha de término (Chile)"
                    }
                )
            })
            .unwrap_or_default();
        let mut progress = String::new();
        if let (Some(organization_id), Some(user_id)) = (tenant, owner) {
            if matches!(kind.as_str(), "audit" | "trial7" | "trial12") {
                let scope = crate::domain::tenant::TenantContext {
                    organization_id,
                    user_id,
                    role: crate::domain::tenant::Role::Owner,
                };
                if let Ok(Ok(report)) = tokio::time::timeout(
                    std::time::Duration::from_secs(2),
                    s.audit_room.get_readiness(&scope, None),
                )
                .await
                {
                    progress = format!(
                        "\nPreparación según los registros actuales: {}%. Brechas pendientes: {}.",
                        report.score,
                        report.gaps.len()
                    );
                }
            }
        }
        let text = format!("{}\n\n{body}{progress}{deadline}\n\nAbrir DOCOTEC: {base}{path}\n\nPuedes ajustar los recordatorios en Mi perfil.",org.unwrap_or_default().replace(['\n','\r']," "));
        let message = Message::builder()
            .subject(Content::builder().data(title).build()?)
            .body(
                Body::builder()
                    .text(Content::builder().data(text).build()?)
                    .build(),
            )
            .build();
        let send = s
            .ses
            .send_email()
            .from_email_address(&from)
            .configuration_set_name(&set)
            .email_tags(
                MessageTag::builder()
                    .name("notice")
                    .value(id.to_string())
                    .build()?,
            )
            .destination(Destination::builder().to_addresses(to).build())
            .content(EmailContent::builder().simple(message).build())
            .send();
        match tokio::time::timeout(std::time::Duration::from_secs(5), send).await {
            Ok(Ok(out)) => update(s, id, out.message_id(), "accepted").await?,
            _ => {
                update(s, id, None, "uncertain").await?;
                tracing::error!("lifecycle_delivery_uncertain");
            }
        }
    }
    Ok(())
}

fn mail_enabled(production: bool, sending: bool) -> bool {
    production && sending
}

#[test]
fn mail_requires_production_access_and_sending_enabled() {
    assert!(!mail_enabled(false, true));
    assert!(!mail_enabled(true, false));
    assert!(mail_enabled(true, true));
}
