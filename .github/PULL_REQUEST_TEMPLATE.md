## Resumen
<!-- Qué cambia y por qué -->

## Evidencia de pruebas
<!-- Ver docs/TDD.md. Para una refactorización, indica las pruebas existentes. Para cambios de formato o documentación, describe la verificación. -->
- Comportamiento y nombre de la prueba
- Falla observada antes del cambio
- Comandos ejecutados y resultados después del cambio

## Checklist
- [ ] Alcance dentro de V1 (5 módulos de `FOUNDATION.md`; sin SIRA/SIGECA, Moodle, SII ni OTIC billing)
- [ ] Cada registro nuevo mapeado a su cláusula NCh 2728:2015 (4–10)
- [ ] Eventos relevantes (aprobaciones, encuestas, cierres, eficacia CAPA) escriben en `audit_events` con timestamp inmutable
- [ ] Aislamiento multi-tenant: toda tabla/consulta/objeto S3 con `organization_id` + políticas RLS; probado acceso cruzado
- [ ] Copy en español chileno (OTEC, SENCE, Relator, No Conformidad, etc.)
- [ ] Tests agregados/actualizados (`cargo test`, `npm test`) y CI en verde
- [ ] Migraciones SQL numeradas, no vacías y revisadas
- [ ] `cdk diff` revisado (adjuntar resumen si hay cambios de infra); sin secretos en git
