# Carpeta del Curso · Guía de prueba

## Preparación

Usa una OTEC de prueba y datos ficticios. Prepara dos ejecuciones del año actual con diseño instruccional, Relator habilitado, asistencia, una nota individual y un diploma de una persona con aprobación registrada. Deja la primera sin respuesta de participante. En la segunda, registra una respuesta de participante y deja pendiente la asistencia. Prueba el acceso del coordinador y del director en sesiones separadas.

Antes de mostrar la solución, observa cómo resolvieron el último caso real. Pide que oculten datos personales. Cronometra el trabajo activo y la espera por separado. Alterna el orden de los métodos entre equipos.

## Demostración de 30 segundos

| Tiempo | Acción y relato |
| --- | --- |
| 0–8 s | Abre la primera Carpeta del Curso. «Falta una respuesta de participante. Podemos mostrar el QR antes de que termine la clase». |
| 8–16 s | Con la respuesta enviada desde otra sesión, selecciona Actualizar respuestas. «Ahora vemos la respuesta y los seis respaldos. La aprobación y el diploma se revisan por separado». |
| 16–24 s | En Modo Auditoría abre la brecha de la cláusula 8. «Queda una carpeta pendiente este año. Aquí se ve que falta la asistencia». |
| 24–30 s | Abre la pestaña de carpetas en una Sala de Auditoría autorizada. «El auditor puede revisar el estado de cada carpeta sin editarla». |

El botón Emitir Diplomas considera la aprobación explícita. Si no se ha registrado una decisión, aplica el criterio de asistencia mínima de 75 % y nota mínima 4,0 cuando hay nota. La entrega por encuesta depende de la configuración de la ejecución. Una respuesta por sí sola no acredita la aprobación. El estado de la carpeta no garantiza la certificación ni comprueba el contenido de cada archivo.

## Verificación técnica local

Usa una base PostgreSQL 16 desechable con las migraciones aplicadas y una tabla DynamoDB local con claves de texto `PK` y `SK`. Ejecuta la API local en `127.0.0.1:8080` con `CONFIG_SOURCE=env`, `APP_ENVIRONMENT=local`, `DEV_AUTH=1`, el rol restringido `otec_app` y `AWS_ENDPOINT_URL` apuntando al emulador. Usa solo credenciales ficticias. No conectes este ejercicio a producción.

En una terminal con Node 20, Python 3 y `psql`, configura `PGHOST` local, `PGPORT`, `PGDATABASE` y `PGUSER` para crear datos de prueba en la misma base con el rol de preparación. Desde la raíz, ejecuta `node scripts/course-evidence-smoke.mjs`. Cada ejecución deja una OTEC ficticia y dos carpetas en el entorno desechable.

La prueba consulta dos veces el semáforo antes de cada cambio, compara las carpetas pendientes con el detalle y vuelve a comprobar el resultado después de registrar una nota, emitir un diploma, recibir una encuesta, cambiar la aprobación y asignar un Relator. Verifica el evento de cierre, la restricción de la prueba gratuita, el ZIP Pro y la revocación de la sala. Los respaldos de prueba contienen referencias ficticias. No se suben archivos ni se cobran suscripciones.

Para comprobar la vista externa, abre el enlace en un perfil de navegador independiente e ingresa el PIN. En la cláusula 8, elige **Revisar respaldos**. Compara las seis comprobaciones y los totales con la carpeta del coordinador. Revoca el enlace desde la sesión interna. La sala abierta debe ocultarse al volver al primer plano o en la siguiente comprobación de acceso, cada minuto mientras está visible. La revocación impide nuevos accesos. No permite retirar información que ya se haya copiado.

## Registro privado por sesión

| Equipo anónimo | Método | Minutos activos | Espera | Doble ingreso | Errores | Verificación sin ayuda | Uso obligatorio |
| --- | --- | --- | --- | --- | --- | --- | --- |
| | | | | | | | |

Registra aparte la próxima ejecución disponible, la decisión de compra, el motivo y la fecha de seguimiento. No guardes RUT, nombres, enlaces de acceso ni respaldos en el repositorio. Para avanzar a una prueba mayor, busca que al menos dos de tres equipos reduzcan el tiempo conjunto sin errores nuevos ni planilla paralela. Detén la prueba ante datos de otra OTEC o diferencias de cálculo sin explicación.
