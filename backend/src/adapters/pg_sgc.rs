//! PostgreSQL adapter for Module 1: Organization profile, Onboarding & SGC Lista Maestra.

use async_trait::async_trait;
use chrono::{Datelike, Utc};
use sqlx::postgres::PgRow;
use sqlx::{PgPool, Row};
use uuid::Uuid;

use crate::adapters::postgres::{db_err, with_tenant_tx};
use crate::domain::entities::{
    CompleteOnboardingInput, CreateSgcDocumentInput, OrganizationProfile, SgcDocument,
    UpdateOrganizationInput, UpdateSgcDocumentInput,
};
use crate::domain::templates::{default_quality_objectives, generate_starter_sgc_documents};
use crate::domain::tenant::TenantContext;
use crate::ports::{PortError, PortResult, SgcRepository};

const ORG_COLS: &str = "id, slug, legal_name, brand_name, rut, sence_code, director_name, \
    logo_key, director_signature_key, modalities, team_size, uses_franquicia_tributaria, \
    certifying_body, next_audit_date, onboarding_completed_at, plan";

const DOC_COLS: &str = "id, code, title, version, clause, status, content_md, storage_key, \
    approved_by, approved_at, updated_at";

fn org_from_row(r: &PgRow) -> OrganizationProfile {
    OrganizationProfile {
        id: r.get("id"),
        slug: r.get("slug"),
        legal_name: r.get("legal_name"),
        brand_name: r.get("brand_name"),
        rut: r.get("rut"),
        sence_code: r.get("sence_code"),
        director_name: r.get("director_name"),
        logo_key: r.get("logo_key"),
        director_signature_key: r.get("director_signature_key"),
        modalities: r.get("modalities"),
        team_size: r.get("team_size"),
        uses_franquicia_tributaria: r.get("uses_franquicia_tributaria"),
        certifying_body: r.get("certifying_body"),
        next_audit_date: r.get("next_audit_date"),
        onboarding_completed_at: r.get("onboarding_completed_at"),
        plan: r.get("plan"),
    }
}

fn doc_from_row(r: &PgRow) -> SgcDocument {
    SgcDocument {
        id: r.get("id"),
        code: r.get("code"),
        title: r.get("title"),
        version: r.get("version"),
        clause: r.get("clause"),
        status: r.get("status"),
        content_md: r.get("content_md"),
        storage_key: r.get("storage_key"),
        approved_by: r.get("approved_by"),
        approved_at: r.get("approved_at"),
        updated_at: r.get("updated_at"),
    }
}

#[derive(Clone)]
pub struct PgSgcRepository {
    pool: PgPool,
}

impl PgSgcRepository {
    pub fn new(pool: PgPool) -> Self {
        Self { pool }
    }
}

#[async_trait]
impl SgcRepository for PgSgcRepository {
    async fn get_current_organization(
        &self,
        ctx: &TenantContext,
    ) -> PortResult<OrganizationProfile> {
        let org_id = ctx.organization_id;
        with_tenant_tx(&self.pool, ctx, move |conn| {
            Box::pin(async move {
                let row = sqlx::query(&format!(
                    "SELECT {ORG_COLS} FROM organizations WHERE id = $1"
                ))
                .bind(org_id)
                .fetch_one(conn)
                .await
                .map_err(db_err)?;
                Ok(org_from_row(&row))
            })
        })
        .await
    }

    async fn update_organization(
        &self,
        ctx: &TenantContext,
        input: &UpdateOrganizationInput,
    ) -> PortResult<OrganizationProfile> {
        let org_id = ctx.organization_id;
        let input = input.clone();
        with_tenant_tx(&self.pool, ctx, move |conn| {
            Box::pin(async move {
                let row = sqlx::query(&format!(
                    "UPDATE organizations SET \
                        brand_name = COALESCE($2, brand_name), \
                        director_name = COALESCE($3, director_name), \
                        logo_key = COALESCE($4, logo_key), \
                        director_signature_key = COALESCE($5, director_signature_key), \
                        modalities = COALESCE($6, modalities), \
                        team_size = COALESCE($7, team_size), \
                        uses_franquicia_tributaria = COALESCE($8, uses_franquicia_tributaria), \
                        certifying_body = COALESCE($9, certifying_body), \
                        next_audit_date = COALESCE($10, next_audit_date), \
                        updated_at = now() \
                     WHERE id = $1 RETURNING {ORG_COLS}"
                ))
                .bind(org_id)
                .bind(&input.brand_name)
                .bind(&input.director_name)
                .bind(&input.logo_key)
                .bind(&input.director_signature_key)
                .bind(&input.modalities)
                .bind(&input.team_size)
                .bind(input.uses_franquicia_tributaria)
                .bind(&input.certifying_body)
                .bind(input.next_audit_date)
                .fetch_one(conn)
                .await
                .map_err(db_err)?;
                Ok(org_from_row(&row))
            })
        })
        .await
    }

    async fn complete_onboarding(
        &self,
        ctx: &TenantContext,
        input: &CompleteOnboardingInput,
    ) -> PortResult<(OrganizationProfile, usize, usize)> {
        let org_id = ctx.organization_id;
        let input = input.clone();
        let current_year = Utc::now().year() as i16;
        with_tenant_tx(&self.pool, ctx, move |conn| {
            Box::pin(async move {
                let row = sqlx::query(&format!(
                    "UPDATE organizations SET \
                        brand_name = $2, \
                        director_name = $3, \
                        modalities = $4, \
                        team_size = $5, \
                        uses_franquicia_tributaria = $6, \
                        certifying_body = $7, \
                        next_audit_date = $8, \
                        logo_key = COALESCE($9, logo_key), \
                        director_signature_key = COALESCE($10, director_signature_key), \
                        onboarding_completed_at = COALESCE(onboarding_completed_at, now()), \
                        updated_at = now() \
                     WHERE id = $1 RETURNING {ORG_COLS}"
                ))
                .bind(org_id)
                .bind(&input.brand_name)
                .bind(&input.director_name)
                .bind(&input.modalities)
                .bind(&input.team_size)
                .bind(input.uses_franquicia_tributaria)
                .bind(&input.certifying_body)
                .bind(input.next_audit_date)
                .bind(&input.logo_key)
                .bind(&input.director_signature_key)
                .fetch_one(&mut *conn)
                .await
                .map_err(db_err)?;
                let org = org_from_row(&row);

                let starter_docs = generate_starter_sgc_documents(
                    &org.legal_name,
                    &input.modalities,
                    input.uses_franquicia_tributaria,
                );
                let mut generated_documents: usize = 0;
                for doc in starter_docs {
                    let res = sqlx::query(
                        "INSERT INTO sgc_documents \
                         (organization_id, code, title, version, clause, status, content_md) \
                         VALUES ($1, $2, $3, 1, $4, 'draft', $5) \
                         ON CONFLICT (organization_id, code, version) DO NOTHING",
                    )
                    .bind(org_id)
                    .bind(doc.code)
                    .bind(doc.title)
                    .bind(doc.clause)
                    .bind(&doc.content_md)
                    .execute(&mut *conn)
                    .await
                    .map_err(db_err)?;
                    generated_documents += res.rows_affected() as usize;
                }

                let default_objs = default_quality_objectives(current_year);
                let mut seeded_objectives: usize = 0;
                for obj in default_objs {
                    let res = sqlx::query(
                        "INSERT INTO quality_objectives \
                         (organization_id, name, metric_key, operator, target_value, unit, year) \
                         VALUES ($1, $2, $3, $4, $5::float8::numeric, $6, $7) \
                         ON CONFLICT (organization_id, metric_key, year) \
                         WHERE metric_key IS NOT NULL DO NOTHING",
                    )
                    .bind(org_id)
                    .bind(obj.name)
                    .bind(obj.metric_key)
                    .bind(obj.operator)
                    .bind(obj.target_value)
                    .bind(obj.unit)
                    .bind(obj.year)
                    .execute(&mut *conn)
                    .await
                    .map_err(db_err)?;
                    seeded_objectives += res.rows_affected() as usize;
                }

                Ok((org, generated_documents, seeded_objectives))
            })
        })
        .await
    }

    async fn list_documents(
        &self,
        ctx: &TenantContext,
        clause: Option<i16>,
        status: Option<&str>,
        latest_only: bool,
    ) -> PortResult<Vec<SgcDocument>> {
        let org_id = ctx.organization_id;
        let status = status.map(str::to_owned);
        with_tenant_tx(&self.pool, ctx, move |conn| {
            Box::pin(async move {
                let sql = if latest_only {
                    format!(
                        "SELECT DISTINCT ON (code) {DOC_COLS} \
                         FROM sgc_documents \
                         WHERE organization_id = $1 \
                           AND ($2::smallint IS NULL OR clause = $2) \
                           AND ($3::text IS NULL OR status = $3) \
                         ORDER BY code ASC, version DESC"
                    )
                } else {
                    format!(
                        "SELECT {DOC_COLS} \
                         FROM sgc_documents \
                         WHERE organization_id = $1 \
                           AND ($2::smallint IS NULL OR clause = $2) \
                           AND ($3::text IS NULL OR status = $3) \
                         ORDER BY clause ASC, code ASC, version DESC"
                    )
                };
                let rows = sqlx::query(&sql)
                    .bind(org_id)
                    .bind(clause)
                    .bind(&status)
                    .fetch_all(conn)
                    .await
                    .map_err(db_err)?;
                Ok(rows.iter().map(doc_from_row).collect())
            })
        })
        .await
    }

    async fn create_document(
        &self,
        ctx: &TenantContext,
        input: &CreateSgcDocumentInput,
    ) -> PortResult<SgcDocument> {
        let org_id = ctx.organization_id;
        let input = input.clone();
        with_tenant_tx(&self.pool, ctx, move |conn| {
            Box::pin(async move {
                let row = sqlx::query(&format!(
                    "INSERT INTO sgc_documents \
                     (organization_id, code, title, version, clause, status, content_md, storage_key) \
                     VALUES ($1, $2, $3, 1, $4, 'draft', $5, $6) \
                     RETURNING {DOC_COLS}"
                ))
                .bind(org_id)
                .bind(&input.code)
                .bind(&input.title)
                .bind(input.clause)
                .bind(&input.content_md)
                .bind(&input.storage_key)
                .fetch_one(conn)
                .await
                .map_err(db_err)?;
                Ok(doc_from_row(&row))
            })
        })
        .await
    }

    async fn update_document(
        &self,
        ctx: &TenantContext,
        doc_id: Uuid,
        input: &UpdateSgcDocumentInput,
    ) -> PortResult<SgcDocument> {
        let org_id = ctx.organization_id;
        let input = input.clone();
        with_tenant_tx(&self.pool, ctx, move |conn| {
            Box::pin(async move {
                let current = sqlx::query(
                    "SELECT status FROM sgc_documents WHERE id = $1 AND organization_id = $2",
                )
                .bind(doc_id)
                .bind(org_id)
                .fetch_one(&mut *conn)
                .await
                .map_err(db_err)?;
                let status: String = current.get("status");
                if status != "draft" {
                    return Err(PortError::Conflict(
                        "Solo se pueden editar documentos en borrador; crea una nueva versión."
                            .to_owned(),
                    ));
                }

                let row = sqlx::query(&format!(
                    "UPDATE sgc_documents SET \
                        title = COALESCE($3, title), \
                        content_md = COALESCE($4, content_md), \
                        storage_key = COALESCE($5, storage_key), \
                        updated_at = now() \
                     WHERE id = $1 AND organization_id = $2 \
                     RETURNING {DOC_COLS}"
                ))
                .bind(doc_id)
                .bind(org_id)
                .bind(&input.title)
                .bind(&input.content_md)
                .bind(&input.storage_key)
                .fetch_one(conn)
                .await
                .map_err(db_err)?;
                Ok(doc_from_row(&row))
            })
        })
        .await
    }

    async fn approve_document(&self, ctx: &TenantContext, doc_id: Uuid) -> PortResult<SgcDocument> {
        let org_id = ctx.organization_id;
        let actor_id = ctx.user_id;
        with_tenant_tx(&self.pool, ctx, move |conn| {
            Box::pin(async move {
                let current = sqlx::query(
                    "SELECT code, status FROM sgc_documents WHERE id = $1 AND organization_id = $2",
                )
                .bind(doc_id)
                .bind(org_id)
                .fetch_one(&mut *conn)
                .await
                .map_err(db_err)?;
                let code: String = current.get("code");
                let status: String = current.get("status");
                if status != "draft" {
                    return Err(PortError::Conflict(
                        "Solo se pueden aprobar documentos en estado borrador.".to_owned(),
                    ));
                }

                sqlx::query(
                    "UPDATE sgc_documents \
                     SET status = 'obsolete', updated_at = now() \
                     WHERE organization_id = $1 AND code = $2 AND status = 'approved' AND id <> $3",
                )
                .bind(org_id)
                .bind(&code)
                .bind(doc_id)
                .execute(&mut *conn)
                .await
                .map_err(db_err)?;

                let row = sqlx::query(&format!(
                    "UPDATE sgc_documents \
                     SET status = 'approved', approved_by = $3, approved_at = now(), updated_at = now() \
                     WHERE id = $1 AND organization_id = $2 \
                     RETURNING {DOC_COLS}"
                ))
                .bind(doc_id)
                .bind(org_id)
                .bind(actor_id)
                .fetch_one(conn)
                .await
                .map_err(db_err)?;
                Ok(doc_from_row(&row))
            })
        })
        .await
    }

    async fn new_document_version(
        &self,
        ctx: &TenantContext,
        doc_id: Uuid,
        input: &UpdateSgcDocumentInput,
    ) -> PortResult<SgcDocument> {
        let org_id = ctx.organization_id;
        let input = input.clone();
        with_tenant_tx(&self.pool, ctx, move |conn| {
            Box::pin(async move {
                let src = sqlx::query(&format!(
                    "SELECT {DOC_COLS} FROM sgc_documents WHERE id = $1 AND organization_id = $2"
                ))
                .bind(doc_id)
                .bind(org_id)
                .fetch_one(&mut *conn)
                .await
                .map_err(db_err)?;
                let base = doc_from_row(&src);

                let max_ver: i32 = sqlx::query_scalar(
                    "SELECT COALESCE(MAX(version), 0) FROM sgc_documents \
                     WHERE organization_id = $1 AND code = $2",
                )
                .bind(org_id)
                .bind(&base.code)
                .fetch_one(&mut *conn)
                .await
                .map_err(db_err)?;

                let title = input.title.unwrap_or(base.title);
                let content_md = input.content_md.or(base.content_md);
                let storage_key = input.storage_key.or(base.storage_key);

                let row = sqlx::query(&format!(
                    "INSERT INTO sgc_documents \
                     (organization_id, code, title, version, clause, status, content_md, storage_key) \
                     VALUES ($1, $2, $3, $4, $5, 'draft', $6, $7) \
                     RETURNING {DOC_COLS}"
                ))
                .bind(org_id)
                .bind(&base.code)
                .bind(&title)
                .bind(max_ver + 1)
                .bind(base.clause)
                .bind(&content_md)
                .bind(&storage_key)
                .fetch_one(conn)
                .await
                .map_err(db_err)?;
                Ok(doc_from_row(&row))
            })
        })
        .await
    }
}
