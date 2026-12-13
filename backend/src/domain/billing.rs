//! Pure domain rules for UF-indexed Chilean OTEC plans, plan gating,
//! and constant-time HMAC-SHA256 webhook verification (Flow.cl & Mercado Pago).

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use super::entities::PlanCatalogItem;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PlanTier {
    Trial,
    Base,
    Pro,
}

impl PlanTier {
    pub fn parse(s: &str) -> Option<Self> {
        match s.trim() {
            "trial" => Some(Self::Trial),
            "base" => Some(Self::Base),
            "pro" => Some(Self::Pro),
            _ => None,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Trial => "trial",
            Self::Base => "base",
            Self::Pro => "pro",
        }
    }

    pub fn display_name(self) -> &'static str {
        match self {
            Self::Trial => "Prueba Gratis",
            Self::Base => "Plan OTEC Base",
            Self::Pro => "Plan OTEC Pro",
        }
    }

    pub fn price_uf(self) -> f64 {
        match self {
            Self::Trial => 0.0,
            Self::Base => 1.5,
            Self::Pro => 3.0,
        }
    }

    pub fn max_course_runs(self) -> Option<i64> {
        match self {
            Self::Trial => Some(2),
            Self::Base => Some(60),
            Self::Pro => None,
        }
    }

    pub fn max_users(self) -> i64 {
        match self {
            Self::Trial => 2,
            Self::Base => 2,
            Self::Pro => 8,
        }
    }

    pub fn annual_zip_export(self) -> bool {
        matches!(self, Self::Pro)
    }

    pub fn custom_diploma_template(self) -> bool {
        matches!(self, Self::Pro)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BillingProvider {
    Flow,
    MercadoPago,
}

impl BillingProvider {
    pub fn parse(s: &str) -> Option<Self> {
        match s.trim() {
            "flow" => Some(Self::Flow),
            "mercado_pago" => Some(Self::MercadoPago),
            _ => None,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Flow => "flow",
            Self::MercadoPago => "mercado_pago",
        }
    }
}

/// Converts a UF amount to deterministic CLP integer using the configured UF rate.
pub fn uf_to_clp(price_uf: f64, uf_clp_rate: i32) -> i32 {
    let rate = uf_clp_rate.max(0);
    (price_uf * f64::from(rate)).round() as i32
}

/// Canonical catalog of available plans for Chilean OTECs.
pub fn available_plans(uf_clp_rate: i32) -> Vec<PlanCatalogItem> {
    vec![
        PlanCatalogItem {
            plan: PlanTier::Trial.as_str().to_owned(),
            name: PlanTier::Trial.display_name().to_owned(),
            price_uf: PlanTier::Trial.price_uf(),
            estimated_clp: uf_to_clp(PlanTier::Trial.price_uf(), uf_clp_rate),
            max_course_runs: PlanTier::Trial.max_course_runs(),
            max_users: PlanTier::Trial.max_users(),
            annual_zip_export: PlanTier::Trial.annual_zip_export(),
            custom_diploma_template: PlanTier::Trial.custom_diploma_template(),
            highlights: vec![
                "14 días gratis sin tarjeta".to_owned(),
                "Hasta 2 cursos completos".to_owned(),
                "Encuestas QR y diplomas automáticos".to_owned(),
            ],
        },
        PlanCatalogItem {
            plan: PlanTier::Base.as_str().to_owned(),
            name: PlanTier::Base.display_name().to_owned(),
            price_uf: PlanTier::Base.price_uf(),
            estimated_clp: uf_to_clp(PlanTier::Base.price_uf(), uf_clp_rate),
            max_course_runs: PlanTier::Base.max_course_runs(),
            max_users: PlanTier::Base.max_users(),
            annual_zip_export: PlanTier::Base.annual_zip_export(),
            custom_diploma_template: PlanTier::Base.custom_diploma_template(),
            highlights: vec![
                "Hasta 60 ejecuciones de cursos/año".to_owned(),
                "Relatores ilimitados y Sala de Auditoría".to_owned(),
                "Hasta 2 usuarios internos".to_owned(),
            ],
        },
        PlanCatalogItem {
            plan: PlanTier::Pro.as_str().to_owned(),
            name: PlanTier::Pro.display_name().to_owned(),
            price_uf: PlanTier::Pro.price_uf(),
            estimated_clp: uf_to_clp(PlanTier::Pro.price_uf(), uf_clp_rate),
            max_course_runs: PlanTier::Pro.max_course_runs(),
            max_users: PlanTier::Pro.max_users(),
            annual_zip_export: PlanTier::Pro.annual_zip_export(),
            custom_diploma_template: PlanTier::Pro.custom_diploma_template(),
            highlights: vec![
                "Ejecuciones de cursos ilimitadas".to_owned(),
                "Hasta 8 usuarios internos".to_owned(),
                "Archivo ZIP anual 1-clic y plantillas personalizadas".to_owned(),
            ],
        },
    ]
}

/// Returns remaining full trial days (clamped at 0) when on `trial`, or `0` on paid plans.
pub fn trial_days_remaining(plan: &str, trial_ends_at: DateTime<Utc>, now: DateTime<Utc>) -> i64 {
    if plan != "trial" {
        return 0;
    }
    (trial_ends_at - now).num_days().max(0)
}

/// True if operational write actions must be blocked due to expired trial or inactive plan.
pub fn is_subscription_blocked(
    plan: &str,
    plan_status: &str,
    trial_ends_at: DateTime<Utc>,
    now: DateTime<Utc>,
) -> bool {
    if matches!(plan_status, "expired" | "canceled" | "pending_payment") {
        return true;
    }
    plan == "trial" && now > trial_ends_at
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PlanAction {
    CreateCourseRun,
    IssueDiplomas,
    CreateAuditRoom,
    AnnualZipExport,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PlanGateError {
    TrialExpired(String),
    LimitExceeded {
        plan: String,
        limit_kind: &'static str,
        current: i64,
        max: i64,
        message: String,
    },
}

/// Deterministic plan gating rule evaluated before operational write actions.
pub fn enforce_plan_limit(
    action: PlanAction,
    plan: &str,
    plan_status: &str,
    trial_ends_at: DateTime<Utc>,
    course_runs_used: i64,
    now: DateTime<Utc>,
) -> Result<(), PlanGateError> {
    if is_subscription_blocked(plan, plan_status, trial_ends_at, now) {
        let msg = if plan_status == "pending_payment" {
            "Este OTEC requiere activar un plan de pago (Plan OTEC Base o Pro) en /suscripcion \
             porque tu cuenta ya utilizó su prueba gratuita."
        } else {
            "Tu período de prueba gratuita finalizó o tu suscripción está inactiva. \
             Activa Plan OTEC Base o Plan OTEC Pro en /suscripcion para continuar."
        };
        return Err(PlanGateError::TrialExpired(msg.to_owned()));
    }

    if action == PlanAction::AnnualZipExport {
        let tier = PlanTier::parse(plan).unwrap_or(PlanTier::Trial);
        if !tier.annual_zip_export() {
            return Err(PlanGateError::LimitExceeded {
                plan: tier.as_str().to_owned(),
                limit_kind: "annual_zip_export",
                current: 0,
                max: 0,
                message: "El Archivo Anual de Evidencias (ZIP 1-Clic) está disponible en \
                          Plan OTEC Pro. Actualiza tu suscripción en /suscripcion."
                    .to_owned(),
            });
        }
    }

    if action == PlanAction::CreateCourseRun {
        let tier = PlanTier::parse(plan).unwrap_or(PlanTier::Trial);
        if let Some(max) = tier.max_course_runs() {
            if course_runs_used >= max {
                let message = match tier {
                    PlanTier::Trial => format!(
                        "Alcanzaste el límite de {max} ejecuciones de cursos de la Prueba Gratis. \
                         Actualiza a Plan OTEC Base o Pro en /suscripcion."
                    ),
                    PlanTier::Base => format!(
                        "Alcanzaste el límite anual de {max} ejecuciones de cursos del Plan OTEC Base. \
                         Actualiza a Plan OTEC Pro en /suscripcion."
                    ),
                    PlanTier::Pro => String::new(),
                };
                return Err(PlanGateError::LimitExceeded {
                    plan: tier.as_str().to_owned(),
                    limit_kind: "course_runs",
                    current: course_runs_used,
                    max,
                    message,
                });
            }
        }
    }

    Ok(())
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WebhookStatusOutcome {
    Activated,
    PaymentFailed,
    Canceled,
    Ignored,
}

pub fn map_flow_status(status: &str) -> WebhookStatusOutcome {
    match status.trim().to_ascii_lowercase().as_str() {
        "paid" => WebhookStatusOutcome::Activated,
        "rejected" => WebhookStatusOutcome::PaymentFailed,
        "canceled" | "cancelled" => WebhookStatusOutcome::Canceled,
        _ => WebhookStatusOutcome::Ignored,
    }
}

pub fn map_mercado_pago_status(status: &str) -> WebhookStatusOutcome {
    match status.trim().to_ascii_lowercase().as_str() {
        "approved" | "authorized" => WebhookStatusOutcome::Activated,
        "rejected" | "failed" => WebhookStatusOutcome::PaymentFailed,
        "cancelled" | "canceled" => WebhookStatusOutcome::Canceled,
        _ => WebhookStatusOutcome::Ignored,
    }
}

/// Pure RFC 2104 HMAC-SHA256 implementation backed by `sha2::Sha256`.
pub fn hmac_sha256(key: &[u8], message: &[u8]) -> [u8; 32] {
    const BLOCK_SIZE: usize = 64;
    let mut key_block = [0u8; BLOCK_SIZE];
    if key.len() > BLOCK_SIZE {
        let digest = Sha256::digest(key);
        key_block[..digest.len()].copy_from_slice(&digest);
    } else {
        key_block[..key.len()].copy_from_slice(key);
    }

    let mut ipad = [0x36u8; BLOCK_SIZE];
    let mut opad = [0x5cu8; BLOCK_SIZE];
    for ((ip, op), &kb) in ipad.iter_mut().zip(opad.iter_mut()).zip(key_block.iter()) {
        *ip ^= kb;
        *op ^= kb;
    }

    let mut inner = Sha256::new();
    inner.update(ipad);
    inner.update(message);
    let inner_hash = inner.finalize();

    let mut outer = Sha256::new();
    outer.update(opad);
    outer.update(inner_hash);
    let out = outer.finalize();

    let mut result = [0u8; 32];
    result.copy_from_slice(&out);
    result
}

/// Constant-time byte-slice equality check (prevents timing side-channels on MAC checks).
pub fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (&x, &y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

/// Computes lowercase hex HMAC-SHA256 for a secret and payload.
pub fn hmac_sha256_hex(secret: &str, message: &[u8]) -> String {
    hex::encode(hmac_sha256(secret.as_bytes(), message))
}

/// Verifies a hex-encoded HMAC-SHA256 signature in constant time. Fails closed on empty secret.
pub fn verify_hmac_sha256_hex(secret: &str, message: &[u8], provided_hex: &str) -> bool {
    if secret.trim().is_empty() {
        return false;
    }
    let Ok(provided_bytes) = hex::decode(provided_hex.trim()) else {
        return false;
    };
    let expected = hmac_sha256(secret.as_bytes(), message);
    constant_time_eq(&expected, &provided_bytes)
}

/// Builds Flow.cl canonical signing string by sorting non-`s` key-value pairs ascending
/// and concatenating `key1val1key2val2...`.
pub fn flow_canonical_string(fields: &[(&str, String)]) -> String {
    let mut pairs: Vec<(&str, &str)> = fields
        .iter()
        .filter(|(k, _)| !k.is_empty() && *k != "s")
        .map(|(k, v)| (*k, v.as_str()))
        .collect();
    pairs.sort_by(|a, b| a.0.cmp(b.0));
    let mut out = String::new();
    for (k, v) in pairs {
        out.push_str(k);
        out.push_str(v);
    }
    out
}

/// Verifies Flow.cl webhook signature:
/// - When `X-Flow-Signature` header is present: verifies `HMAC-SHA256(secret, raw_body)`.
/// - Otherwise when JSON `s` field is present: verifies `HMAC-SHA256(secret, canonical_string)`.
pub fn verify_flow_signature(
    secret: &str,
    raw_body: &[u8],
    header_sig: Option<&str>,
    canonical_fields: &[(&str, String)],
    body_sig: Option<&str>,
) -> bool {
    if let Some(sig) = header_sig.map(str::trim).filter(|s| !s.is_empty()) {
        return verify_hmac_sha256_hex(secret, raw_body, sig);
    }
    if let Some(sig) = body_sig.map(str::trim).filter(|s| !s.is_empty()) {
        let canonical = flow_canonical_string(canonical_fields);
        return verify_hmac_sha256_hex(secret, canonical.as_bytes(), sig);
    }
    false
}

/// Verifies Mercado Pago `x-signature` (`ts=<epoch>,v1=<hex>`) and `x-request-id`
/// against manifest `id:{data_id};request-id:{x_request_id};ts:{ts};`.
pub fn verify_mercado_pago_signature(
    secret: &str,
    x_signature: Option<&str>,
    x_request_id: Option<&str>,
    data_id: &str,
) -> bool {
    if secret.trim().is_empty() || data_id.trim().is_empty() {
        return false;
    }
    let Some(sig_header) = x_signature.map(str::trim).filter(|s| !s.is_empty()) else {
        return false;
    };
    let Some(req_id) = x_request_id.map(str::trim).filter(|s| !s.is_empty()) else {
        return false;
    };

    let mut ts: Option<&str> = None;
    let mut v1: Option<&str> = None;
    for part in sig_header.split(',') {
        if let Some((k, v)) = part.trim().split_once('=') {
            match k.trim() {
                "ts" => ts = Some(v.trim()),
                "v1" => v1 = Some(v.trim()),
                _ => {}
            }
        }
    }

    let (Some(ts), Some(v1)) = (ts.filter(|s| !s.is_empty()), v1.filter(|s| !s.is_empty())) else {
        return false;
    };

    let manifest = format!("id:{};request-id:{req_id};ts:{ts};", data_id.trim());
    verify_hmac_sha256_hex(secret, manifest.as_bytes(), v1)
}

#[cfg(test)]
mod tests {
    use chrono::Duration;

    use super::*;

    #[test]
    fn hmac_sha256_matches_rfc_4231_test_case_1_and_2() {
        // RFC 4231 Test Case 1: key = 0x0b * 20, data = "Hi There"
        let key1 = [0x0bu8; 20];
        let mac1 = hex::encode(hmac_sha256(&key1, b"Hi There"));
        assert_eq!(
            mac1,
            "b0344c61d8db38535ca8afceaf0bf12b881dc200c9833da726e9376c2e32cff7"
        );

        // RFC 4231 Test Case 2: key = "Jefe", data = "what do ya want for nothing?"
        let mac2 = hex::encode(hmac_sha256(b"Jefe", b"what do ya want for nothing?"));
        assert_eq!(
            mac2,
            "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843"
        );
    }

    #[test]
    fn hmac_sha256_handles_keys_longer_than_block_size() {
        // RFC 4231 Test Case 6: key = 0xaa * 131
        let key6 = [0xaau8; 131];
        let data6 = b"Test Using Larger Than Block-Size Key - Hash Key First";
        let mac6 = hex::encode(hmac_sha256(&key6, data6));
        assert_eq!(
            mac6,
            "60e431591ee0b67f0d8a26aacbf5b77f8e0bc6213728c5140546040f0ee37f54"
        );
    }

    #[test]
    fn uf_to_clp_computes_canonical_prices() {
        assert_eq!(uf_to_clp(0.0, 38_500), 0);
        assert_eq!(uf_to_clp(1.5, 38_500), 57_750);
        assert_eq!(uf_to_clp(3.0, 38_500), 115_500);
        let plans = available_plans(38_500);
        assert_eq!(plans.len(), 3);
        assert_eq!(plans[0].max_course_runs, Some(2));
        assert_eq!(plans[1].max_course_runs, Some(60));
        assert_eq!(plans[2].max_course_runs, None);
    }

    #[test]
    fn plan_gating_enforces_trial_base_pro_and_expiry() {
        let now = Utc::now();
        let active_trial_end = now + Duration::days(7);
        let expired_trial_end = now - Duration::hours(1);

        // Trial: 0 and 1 runs allowed, 2nd existing blocks 3rd creation
        assert!(enforce_plan_limit(
            PlanAction::CreateCourseRun,
            "trial",
            "trialing",
            active_trial_end,
            1,
            now
        )
        .is_ok());
        assert!(matches!(
            enforce_plan_limit(
                PlanAction::CreateCourseRun,
                "trial",
                "trialing",
                active_trial_end,
                2,
                now
            ),
            Err(PlanGateError::LimitExceeded {
                limit_kind: "course_runs",
                current: 2,
                max: 2,
                ..
            })
        ));

        // Expired trial blocks diplomas, audit rooms, and course runs
        assert!(matches!(
            enforce_plan_limit(
                PlanAction::IssueDiplomas,
                "trial",
                "trialing",
                expired_trial_end,
                0,
                now
            ),
            Err(PlanGateError::TrialExpired(_))
        ));
        assert!(matches!(
            enforce_plan_limit(
                PlanAction::CreateAuditRoom,
                "base",
                "canceled",
                active_trial_end,
                0,
                now
            ),
            Err(PlanGateError::TrialExpired(_))
        ));

        // Base: 59 allowed, 60 blocked
        assert!(enforce_plan_limit(
            PlanAction::CreateCourseRun,
            "base",
            "active",
            expired_trial_end,
            59,
            now
        )
        .is_ok());
        assert!(matches!(
            enforce_plan_limit(
                PlanAction::CreateCourseRun,
                "base",
                "active",
                expired_trial_end,
                60,
                now
            ),
            Err(PlanGateError::LimitExceeded {
                limit_kind: "course_runs",
                max: 60,
                ..
            })
        ));

        // Pro: unlimited + annual ZIP export enabled
        assert!(enforce_plan_limit(
            PlanAction::CreateCourseRun,
            "pro",
            "active",
            expired_trial_end,
            500,
            now
        )
        .is_ok());
        assert!(enforce_plan_limit(
            PlanAction::AnnualZipExport,
            "pro",
            "active",
            expired_trial_end,
            0,
            now
        )
        .is_ok());
        assert!(matches!(
            enforce_plan_limit(
                PlanAction::AnnualZipExport,
                "base",
                "active",
                expired_trial_end,
                0,
                now
            ),
            Err(PlanGateError::LimitExceeded {
                limit_kind: "annual_zip_export",
                ..
            })
        ));
        assert!(matches!(
            enforce_plan_limit(
                PlanAction::AnnualZipExport,
                "trial",
                "trialing",
                active_trial_end,
                0,
                now
            ),
            Err(PlanGateError::LimitExceeded {
                limit_kind: "annual_zip_export",
                ..
            })
        ));
    }

    #[test]
    fn flow_signature_verifies_header_and_canonical_body_and_rejects_tampering() {
        let secret = "flow_test_secret_123";
        let raw = br#"{"event_id":"evt_1","plan":"base","status":"paid"}"#;
        let sig = hmac_sha256_hex(secret, raw);

        assert!(verify_flow_signature(secret, raw, Some(&sig), &[], None));
        assert!(!verify_flow_signature(
            secret,
            b"tampered",
            Some(&sig),
            &[],
            None
        ));
        assert!(!verify_flow_signature("", raw, Some(&sig), &[], None));

        // Canonical body `s` field fallback
        let fields = vec![
            ("status", "paid".to_owned()),
            ("event_id", "evt_1".to_owned()),
            ("plan", "base".to_owned()),
        ];
        let canonical = flow_canonical_string(&fields);
        assert_eq!(canonical, "event_idevt_1planbasestatuspaid");
        let s_sig = hmac_sha256_hex(secret, canonical.as_bytes());
        assert!(verify_flow_signature(
            secret,
            raw,
            None,
            &fields,
            Some(&s_sig)
        ));
        assert!(!verify_flow_signature(
            secret,
            raw,
            None,
            &fields,
            Some("deadbeef")
        ));
    }

    #[test]
    fn mercado_pago_signature_verifies_manifest_and_rejects_bad_headers() {
        let secret = "mp_webhook_secret_xyz";
        let manifest = "id:preapproval_777;request-id:req-abc-1;ts:1700000000;";
        let v1 = hmac_sha256_hex(secret, manifest.as_bytes());
        let header = format!("ts=1700000000,v1={v1}");

        assert!(verify_mercado_pago_signature(
            secret,
            Some(&header),
            Some("req-abc-1"),
            "preapproval_777"
        ));
        assert!(!verify_mercado_pago_signature(
            secret,
            Some(&header),
            Some("req-other"),
            "preapproval_777"
        ));
        assert!(!verify_mercado_pago_signature(
            secret,
            Some("ts=1700000000"),
            Some("req-abc-1"),
            "preapproval_777"
        ));
        assert!(!verify_mercado_pago_signature(
            "",
            Some(&header),
            Some("req-abc-1"),
            "preapproval_777"
        ));
    }

    #[test]
    fn pending_payment_blocks_additional_otec_until_activated() {
        let now = Utc::now();
        let future = now + chrono::Duration::days(10);
        assert!(is_subscription_blocked(
            "base",
            "pending_payment",
            future,
            now
        ));
        let err = enforce_plan_limit(
            PlanAction::CreateCourseRun,
            "base",
            "pending_payment",
            future,
            0,
            now,
        )
        .unwrap_err();
        match err {
            PlanGateError::TrialExpired(msg) => {
                assert!(msg.contains("ya utilizó su prueba gratuita"));
            }
            other => panic!("expected TrialExpired, got {other:?}"),
        }
    }
}
