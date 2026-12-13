//! PostgreSQL adapter for Google OAuth 2.0 user authentication, auto-linked memberships,
//! and new trial OTEC provisioning via narrow `SECURITY DEFINER` database functions.

use async_trait::async_trait;
use sqlx::postgres::PgRow;
use sqlx::{PgPool, Row};
use uuid::Uuid;

use crate::adapters::postgres::db_err;
use crate::domain::entities::{AuthenticatedUserProfile, Organization, UpdateUserProfileInput};
use crate::domain::jwt::GoogleIdClaims;
use crate::ports::{AuthRepository, PortResult};

fn user_from_row(r: &PgRow) -> AuthenticatedUserProfile {
    AuthenticatedUserProfile {
        id: r.get("id"),
        email: r.get("email"),
        full_name: r.get("full_name"),
        avatar_url: r.get("avatar_url"),
        hosted_domain: r.get("hosted_domain"),
        phone: r.get("phone"),
        onboarding_intent: r.get("onboarding_intent"),
        notification_prefs: r.get("notification_prefs"),
    }
}

fn org_from_row(r: &PgRow) -> Organization {
    Organization {
        id: r.get("id"),
        slug: r.get("slug"),
        legal_name: r.get("legal_name"),
        brand_name: r.get("brand_name"),
        rut: r.get("rut"),
        sence_code: r.get("sence_code"),
        role: r.get("role"),
        plan: r.get("plan"),
        plan_status: r.get("plan_status"),
    }
}

#[derive(Clone)]
pub struct PgAuthRepository {
    pool: PgPool,
}

impl PgAuthRepository {
    pub fn new(pool: PgPool) -> Self {
        Self { pool }
    }
}

#[async_trait]
impl AuthRepository for PgAuthRepository {
    async fn authenticate_google_user(
        &self,
        claims: &GoogleIdClaims,
    ) -> PortResult<AuthenticatedUserProfile> {
        let row = sqlx::query(
            "SELECT id, email, full_name, avatar_url, hosted_domain, \
                    phone, onboarding_intent, notification_prefs \
             FROM app_authenticate_google_user($1, $2, $3, $4, $5)",
        )
        .bind(&claims.sub)
        .bind(&claims.email)
        .bind(claims.full_name.as_deref())
        .bind(claims.picture.as_deref())
        .bind(claims.hosted_domain.as_deref())
        .fetch_one(&self.pool)
        .await
        .map_err(db_err)?;

        Ok(user_from_row(&row))
    }

    async fn get_user_by_id(&self, user_id: Uuid) -> PortResult<Option<AuthenticatedUserProfile>> {
        let row = sqlx::query(
            "SELECT id, email, full_name, avatar_url, hosted_domain, \
                    phone, onboarding_intent, notification_prefs \
             FROM app_get_user_by_id($1)",
        )
        .bind(user_id)
        .fetch_optional(&self.pool)
        .await
        .map_err(db_err)?;

        Ok(row.as_ref().map(user_from_row))
    }

    async fn update_user_profile(
        &self,
        user_id: Uuid,
        input: &UpdateUserProfileInput,
    ) -> PortResult<AuthenticatedUserProfile> {
        let row = sqlx::query(
            "SELECT id, email, full_name, avatar_url, hosted_domain, \
                    phone, onboarding_intent, notification_prefs \
             FROM app_update_user_profile($1, $2, $3, $4, $5)",
        )
        .bind(user_id)
        .bind(input.full_name.as_deref())
        .bind(input.phone.as_deref())
        .bind(input.onboarding_intent.as_deref())
        .bind(input.notification_prefs.as_ref())
        .fetch_one(&self.pool)
        .await
        .map_err(db_err)?;

        Ok(user_from_row(&row))
    }

    async fn list_user_organizations(&self, user_id: Uuid) -> PortResult<Vec<Organization>> {
        let rows = sqlx::query(
            "SELECT id, slug, legal_name, brand_name, rut, sence_code, role, plan, platform.access(id) AS plan_status \
             FROM app_list_user_organizations($1)",
        )
        .bind(user_id)
        .fetch_all(&self.pool)
        .await
        .map_err(db_err)?;

        Ok(rows.iter().map(org_from_row).collect())
    }

    async fn bootstrap_organization(
        &self,
        user_id: Uuid,
        slug: &str,
        legal_name: &str,
        brand_name: Option<&str>,
        rut: &str,
        sence_code: Option<&str>,
    ) -> PortResult<Organization> {
        let row = sqlx::query(
            "SELECT id, slug, legal_name, brand_name, rut, sence_code, role, plan, plan_status \
             FROM app_bootstrap_organization_for_user($1, $2, $3, $4, $5, $6)",
        )
        .bind(user_id)
        .bind(slug)
        .bind(legal_name)
        .bind(brand_name)
        .bind(rut)
        .bind(sence_code)
        .fetch_one(&self.pool)
        .await
        .map_err(db_err)?;

        Ok(org_from_row(&row))
    }
}
