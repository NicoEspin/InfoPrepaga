> Actualización: la administración de cuentas y el listado paginado `/users` se documentan en [cuentas y sesiones](accounts-and-sessions.md).

# Contrato comercial y verificación

NestJS es la autoridad de datos y permisos. Swagger en desarrollo publica entradas y respuestas de `/crm/*`; el navegador usa las rutas equivalentes `/api/crm/*`. No hay acceso directo a PostgreSQL desde Next.js.

El CRUD privado de archivos del perfil comercial se documenta en [Archivos del lead](lead-attachments.md), incluyendo configuración R2, contratos, límites y recuperación de cargas/borrados interrumpidos.

La importación administrativa de Excel, revisión de duplicados y carga reanudable se documenta en [Importar leads desde Excel](lead-imports.md).

## Modos de reparto

`ignoreWorkload=false` es el valor inicial: asigna a la cuenta habilitada con menos leads de `portfolioClass=ACTIVE`, excluyendo `commercialStage=PROPOSAL` (Venta) y `CLOSED` (No califica). El estado de contacto no modifica ese cálculo. Salir de esas etapas vuelve a incluir el lead si su cartera sigue activa. Los empates se resuelven mediante la rotación persistida.

`ignoreWorkload=true` entrega un lead a cada participante en orden estable (`createdAt`, `id`), sin consultar su carga. Con participantes estables, cada vuelta entrega exactamente uno por cuenta; una vuelta incompleta puede diferir en uno. El cursor global avanza solo con asignaciones automáticas exitosas, sobrevive reinicios y se conserva al alternar modos. Pausar cuentas las excluye; incorporar o reactivar cuentas las incluye en el recorrido desde el cursor, sin compensar turnos anteriores. Las asignaciones manuales no consumen turnos.

Ambos modos usan el bloqueo comercial transaccional existente y cubren ingresos, importaciones autorizadas y pendientes elegibles por antigüedad. Sin participantes, los leads quedan pendientes. Cambiar de modo no mueve carteras asignadas ni dispara un reparto adicional; el proceso habitual continúa con la configuración vigente. Las modificaciones efectivas se auditan en `assignment_settings_audit` con actor, valores anterior/nuevo y fecha; repetir el mismo valor no genera eventos adicionales.

La migración aditiva `20261207120000_assignment_modes` agrega la configuración con valor `false` y la auditoría, preservando el cursor y los datos previos. El despliegue autorizado debe aplicar la migración antes del nuevo backend y luego publicar el frontend. El modo inicial cambia de la rotación anterior a menor carga. Para volver a la rotación, activar el interruptor. Un rollback de código conserva las columnas y auditoría; no eliminar datos ni revertir migraciones aplicadas. El límite de reversión de esta entrega es el selector, los endpoints de configuración y la selección por carga; no afecta permisos ni asignaciones anteriores.

## Operaciones

En el alta manual, ADMIN puede elegir `assignedToId`: debe ser una cuenta activa, no eliminada, con rol ADMIN o VENDEDOR. La recepción automática pausada no impide esta asignación manual, igual que en la reasignación desde el perfil. Omitir el campo conserva el reparto configurado; `null`, una cadena vacía o un UUID inválido se rechazan. La asignación explícita se guarda en la misma transacción de creación, registra al administrador y `automatic=false` en el historial y no consume turnos. La revisión de duplicados conserva el responsable elegido. No requiere migraciones; publicar el backend antes del frontend. Revertir este cambio implica retirar el campo del formulario y de `ManualLeadDto` y restaurar la llamada previa de `createLead`; los responsables ya guardados se conservan.

| NestJS | Entrada / respuesta | Acceso |
| --- | --- | --- |
| `GET /crm/catalogs` | `{statuses:[{id,name}], sources:[...]}`; incluye orígenes inactivos para historial | Ambos roles |
| `POST /crm/sources` | `{name}` → origen de tipo Base | ADMIN |
| `PATCH /crm/sources/:id` | `{isActive}`; solo bases configurables | ADMIN |
| `GET /crm/assignment-settings` | `{ignoreWorkload:boolean}`; configuración global persistida | ADMIN |
| `PATCH /crm/assignment-settings` | `{ignoreWorkload:boolean}` → configuración confirmada; booleano obligatorio | ADMIN |
| `GET /crm/users` | Identidad mínima, roles, `isActive`, `receivesLeads`; nunca contraseña/tokens | ADMIN |
| `PATCH /crm/users/:id` | `{isActive?,receivesLeads?}`; recepción de administradores y vendedores; acceso y recepción se modifican por separado | ADMIN |
| `GET /crm/leads` | Página de leads con origen y responsable | Según asignación |
| `POST /crm/leads` | `{name,sourceId,email?,phone?,company?,observations?,assignedToId?,reviewToken?}` → lead asignado o pendiente | ADMIN |
| `GET /crm/leads/:id` | Lead con `nextActivity` o `null` | Según asignación |
| `PATCH /crm/leads/:id` | Campos de contacto/observaciones + `version`; cambio de origen solo ADMIN | Según asignación |
| `DELETE /crm/leads/:id` | `{version}` → `{deleted:true}`; borrado definitivo del lead y sus relaciones | ADMIN |
| `PATCH /crm/leads/:id/status` | `{status,version}` | Según asignación |
| `PATCH /crm/leads/:id/assignment` | `{assignedToId,version}` | ADMIN |
| `GET /crm/leads/:id/history` | Página de eventos con autor, tipo, detalle y fecha | Según asignación |
| `POST /crm/leads/:id/notes` | `{text}` de 1–500 caracteres → nota con autor | Según asignación |
| `GET /crm/leads/:id/notes` | Notas persistidas con autor, `page` y `pageSize`; orden `createdAt DESC, id DESC` | Según asignación |
| `GET /crm/tasks` | Página de tareas y `counts:{pending,completed}` del conjunto filtrado | Según ámbito |
| `POST /crm/tasks` | Campos de tarea; lead o contacto independiente | Según ámbito |
| `PATCH /crm/tasks/:id` | Campos editables + `version`; `completed:true/false` completa/reabre | Según ámbito |
| `GET /crm/tasks/:id` | Detalle actual con lead vinculado y responsable | Según ámbito |
| `GET /crm/tasks/:id/notes` | Notas con autor y fecha; `page`, `pageSize`; más recientes primero | Según ámbito de la tarea |
| `POST /crm/tasks/:id/notes` | `{text}` de 1–500 caracteres → nota inmutable con autor de la sesión | Según ámbito de la tarea |

En Seguimientos, los eventos del calendario abren el detalle con acciones para editar, completar o reactivar. El listado ofrece «Ver detalle y notas». Las notas de la tarea se guardan en `task_notes`; las del lead vinculado utilizan los endpoints de notas del lead y aparecen también en su perfil. Son destinos independientes, con paginación propia. Sin lead vinculado solo se ofrecen notas de la tarea. Las notas no alteran el estado ni la versión de la tarea. Las lecturas y escrituras verifican `taskScope`: las tareas vinculadas (incluso completadas) y sus notas siguen la asignación vigente del lead; las independientes siguen a su propietario. Las escrituras usan el mismo bloqueo transaccional que las reasignaciones.

Esta funcionalidad requiere la migración aditiva `20261130120000_task_notes`. No modifica registros existentes. Antes de publicar, seguir el procedimiento de [despliegue con migraciones](deploy-vps.md): respaldo, revisión y autorización para migrar producción. Aplicar la migración antes del backend y actualizar luego el frontend. Para revertir el código, se puede conservar la tabla nueva sin perder sus notas.

El perfil muestra notas e historial en listados paginados independientes, con las más recientes primero. `GET /crm/leads/:id/history?excludeNotes=true` excluye eventos `note` antes de paginar y contar; sin ese parámetro conserva la respuesta histórica completa para compatibilidad. No se borran notas ni eventos de auditoría. Cada actividad incluye `assignedToName` (nombre actual del destinatario registrado en `detail.assignedToId`, o `null` si no se puede resolver). No se sustituye por el responsable actual del lead. Las cuentas dadas de baja siguen siendo resolubles mientras exista el registro; el nombre no es una instantánea inmutable. Este cambio no requiere migraciones. Desplegar el backend antes del frontend, que utiliza el nuevo listado de notas y el filtro.

La identidad se consulta mediante `GET /users/me` y el BFF `GET /api/crm/session`. La creación de vendedores conserva `POST /auth/register` restringido a ADMIN; `POST /api/crm/users` lo intermedia y devuelve solo el usuario seguro, sin tokens. Las nuevas contraseñas requieren al menos 8 caracteres y como máximo 72 bytes UTF-8; no se modifican contraseñas existentes. Nombre y apellido admiten hasta 50 caracteres.

Paginación: `page` desde 1, `pageSize` de 1–100, por defecto 20. Respuesta `{items,total,page,pageSize}`. UUIDs para entidades, fechas ISO 8601 y `version` entero positivo. Campos desconocidos o `null` en campos no anulables devuelven 400. Para borrar un contacto opcional se puede enviar cadena vacía; siempre debe quedar teléfono o correo.

### Eliminación definitiva de leads

El perfil comercial ofrece «Eliminar lead» solo a ADMIN, con confirmación explícita y foco inicial en «Cancelar». NestJS vuelve a exigir ADMIN en el controlador y el servicio, incluso para leads asignados al propio vendedor. La confirmación envía la versión del perfil: una versión desactualizada devuelve 409; un lead inexistente, 404. Next.js conserva la validación de origen y sesión y reenvía el JSON de DELETE. Al finalizar, se cierra el perfil y se invalidan las consultas del CRM y del pipeline.

Se borran físicamente el lead, sus movimientos de pipeline, tareas vinculadas (y sus notas), notas, actividades, adjuntos, filas y procedencias de importación, solicitudes web y eventos/reintentos YCloud vinculados. Los demás leads, tareas independientes, usuarios, orígenes y lotes de importación se conservan. Los contadores originales de los lotes y los reportes ya generados son históricos; no se recalculan. Las consultas comerciales nuevas dejan de contar al lead eliminado. Reimportar el archivo o volver a recibir una solicitud externa puede crear un nuevo lead, ya que se eliminan sus referencias de deduplicación.

Los archivos se eliminan primero mediante el flujo existente de adjuntos, que conserva las claves pendientes si falla R2. El borrado final de las relaciones y del lead ocurre en una sola transacción con el bloqueo comercial habitual; vuelve a comprobar versión y ausencia de adjuntos nuevos. Un fallo de almacenamiento, conflicto o interrupción conserva el lead, pero los archivos ya eliminados no se restauran: actualizar el perfil y reintentar. La solicitud del BFF permite hasta 60 segundos; si vence o se pierde la conexión, verificar el estado antes de repetir. El registro operativo `lead-deleted` conserva solo identificadores del actor y del lead, sin datos de contacto. No requiere cambios de esquema ni migraciones. Desplegar backend antes de frontend.

### Filtros de leads

`q` busca nombre, correo, teléfono o empresa sin distinguir mayúsculas. `status`, `sourceId`, `assignedToId`, `unassigned=true|false`; `sort=name|createdAt|updatedAt`, `direction=asc|desc`. Se agrega ID para desempate estable. Todos los filtros se intersectan con el alcance de la sesión. La búsqueda con equivalencia de tildes se registra como deuda, sin prometer esa equivalencia en esta entrega.

### Estados

| Código | Etiqueta |
| --- | --- |
| `NEW` | Nuevo |
| `NO_ANSWER` | No contesta |
| `WHATSAPP` | WhatsApp |
| `OVER_BUDGET` | Fuera de presupuesto |
| `MEDICAL_PREEXISTENCE` | Preexistencia médica |
| `RETIRED` | Jubilado |
| `PROSPECT` | Prospecto |
| `OTHER_INTEREST` | Buscaba otra cosa |
| `ALREADY_CONTRACTED` | Ya contrató |

### Tareas

Crear con `{title,priority,dueAt,duration,leadId?,ownerId?,contact?}`. Prioridad `HIGH|MEDIUM|LOW`, duración 30/60/90 minutos. `dueAt` requiere zona horaria explícita y se guarda como `timestamptz`.

Con lead: debe estar asignado y ser visible; el responsable y contacto se resuelven desde el lead. Sin lead: se requiere contacto; VENDEDOR solo puede crear para sí mismo, ADMIN puede elegir otro vendedor activo. Editar no cambia el vínculo ni el propietario; el contacto vinculado se edita desde el lead.

`createdById` se obtiene de la sesión y conserva el autor aunque cambie el responsable; no se acepta en entradas. Es anulable únicamente para no inventar autoría si existieran registros anteriores a esta migración.

Filtros: `q`, `leadId`, `ownerId`, `priority`, `state=pending|completed`, `from` inclusivo y `to` exclusivo sobre `dueAt`, además de paginación. El calendario convierte sus límites de Buenos Aires a instantes UTC. Los contadores incluyen rango y filtros, independientemente de la página; no representan el dashboard ni conversiones.

### Errores y caché

400 entrada inválida; 401 sesión ausente, vencida o revocada; 403 operación administrativa prohibida; 404 registro inexistente o ajeno; 409 versión obsoleta o nombre de base repetido; 429 límite de solicitudes. Refrescar el registro antes de reintentar un 409; nunca sobrescribir automáticamente.

El BFF valida origen de mutaciones, limita cuerpo y rutas, usa `Cache-Control: private, no-store` y no reenvía cookies/headers arbitrarios. Se conserva la restauración manual de sesión; no se reejecutan mutaciones tras renovar.

## Migraciones de desarrollo

Usar Node 24.22.1 y pnpm 10.32.1. Verificar que `DATABASE_URL` señale una base local de desarrollo autorizada, nunca producción. Conservar los secretos existentes fuera de Git.

```powershell
pnpm -C backend prisma:generate
pnpm -C backend exec prisma validate
# Solo después de revisar la URL de una base de desarrollo:
pnpm -C backend prisma:deploy
```

La nueva migración agrega tablas, índices, FKs, catálogos iniciales y fila de coordinación. Conserva usuarios y sesiones; todos los vendedores empiezan con recepción pausada. El seed de administrador sigue siendo una operación explícita separada. Repetir `prisma:deploy` no duplica orígenes ni aplica nuevamente la migración.

## Verificación reproducible

```powershell
pnpm -C backend format:check
pnpm -C backend lint
pnpm -C backend typecheck
pnpm -C backend test --runInBand
pnpm -C backend build
pnpm -C frontend format:check
pnpm -C frontend lint:strict
pnpm -C frontend typecheck
node --experimental-strip-types frontend/scripts/verify-followups.mjs
node --experimental-strip-types frontend/scripts/verify-lead-profile.mjs
node --experimental-strip-types frontend/scripts/verify-avalian.mjs
node --experimental-strip-types frontend/scripts/verify-crm-profile.mjs
$env:BUILD_STANDALONE='true'
pnpm -C frontend build
# Credenciales únicamente de una base descartable localhost/starter_test:
$env:CRM_TEST_DATABASE_URL='postgresql://crm_test@127.0.0.1:55487/starter_test'
pnpm -C backend test:e2e --runInBand
node scripts/verify-crm.mjs
# Con Playwright disponible en el entorno (sin instalar dependencias adicionales):
node scripts/verify-task-notes.cjs
```

Las pruebas comerciales solo se ejecutan con `CRM_TEST_DATABASE_URL`; sin ella Jest las marca omitidas. Cada ejecución usa un esquema nuevo en `starter_test`, aplica migraciones y conserva los registros sintéticos para inspección. No borra ni usa esquemas existentes. El harness BFF arranca y detiene sus propios servidores 3320/3321; requiere builds actuales. `CRM_BROWSER_PREVIEW=true` los mantiene disponibles para inspección con cuentas sintéticas hasta Ctrl+C. No usar esos ejemplos fuera del entorno descartable.

El harness de notas `scripts/verify-task-notes.cjs` utiliza los puertos 3333/3334 y Playwright/Chrome disponibles en el entorno; arranca y detiene sus propios servidores. Comprueba las vistas semanal y mensual, notas separadas, persistencia, completar/reactivar, edición, Escape y el diálogo en escritorio/móvil. La verificación local de la migración nueva conservó leads, tareas y notas existentes al actualizar desde el historial previo. Las tres pruebas de API de notas pasaron, incluyendo aislamiento tras reasignación y tareas independientes. La suite comercial completa obtuvo 10/11: su comprobación anterior de contraseña espera rechazar `short-pass`, aunque la política vigente admite desde ocho caracteres. El diff completo entre migraciones y esquema también muestra diferencias previas de claves foráneas, idénticas a `HEAD`; no hay divergencias nuevas en `task_notes`. No corregir migraciones aplicadas como parte de esta funcionalidad. La ejecución local usó Node 24.13.0, que emite una advertencia por estar debajo de la versión requerida por los paquetes.

Los resultados concretos de esta entrega y las limitaciones operativas se registran en [deuda técnica](technical-debt.md).

## Reportes y Pipeline persistente

Ver [contrato comercial v1](commercial-reports.md) para endpoints, selección histórica, asignación manual a ADMIN, fotografía inmutable, idempotencia y PDF sin R2. Las operaciones están documentadas en Swagger.

## Integración YCloud

Ver [guía operativa y contrato de captación](ycloud-integration.md). Migraciones `20261117120000_ycloud_inbound` y `20261119120000_ycloud_test_messages`, Prisma 6.19.3.

| Método y ruta NestJS | Autenticación y respuesta |
| --- | --- |
| `POST /webhooks/ycloud` | Solo este método usa `@Public()` respecto de JWT; guard HMAC-SHA256 sobre rawBody, YCloud-Signature y ±300s. 128 KiB, JSON sin compresión, 600/min/IP/instancia. 200 accepted después del almacenamiento; 200 duplicate; 400 inválido, 401 firma, 403 cuenta, 413 tamaño, 415 contenido, 429 caudal, 503 pausado/almacenamiento. |
| `GET /crm/integrations/ycloud/events` | JWT de sesión + ADMIN en guard y servicio. `page=1`, `pageSize=20` (máx.100), `status=PENDING/PROCESSED/IGNORED/REVIEW/EXHAUSTED`. `{enabled,allowNonAdTestMessages,items,total,page,pageSize}`; cada item incluye `isTestMessage`, sin datos de contacto ni lista de remitentes. |
| `GET /crm/integrations/ycloud/events/:id` | JWT + ADMIN. Metadatos mínimos del ingreso y últimos 20 reintentos; 404 si no existe. |
| `POST /crm/integrations/ycloud/events/:id/retry` | JWT + ADMIN. Sin datos de edición; encola REVIEW/EXHAUSTED y audita actor/estado/código/intentos previos. 200 `{result:"queued"}`; 409 para estados no reintentables y contacto insuficiente/versión incompatible. |

El relay público Next.js conserva la ruta `/webhooks/ycloud` y los bytes de firma; no requiere sesión ni Origin de navegador. Las operaciones administrativas usan `/api/crm/integrations/ycloud/events...` con la sesión y comprobación de Origin habituales del BFF. VENDEDOR no puede consultar ni reprocesar inbox. El historial YCloud de cada lead sí sigue el alcance comercial ya existente.

Los ingresos se procesan después del HTTP en PostgreSQL y comparten el bloqueo de reparto. No cambian reportes, fechas ni atribución inicial de contactos vinculados. No hay automatización de respuestas ni integración con Avalian.

La excepción `YCLOUD_ALLOW_NON_AD_TEST_MESSAGES` es configuración privada del despliegue, apagada por defecto; requiere `YCLOUD_TEST_SENDERS` válido. No hay toggle público ni argumento de webhook para habilitarla. `isTestMessage` se guarda en inbox, detalle ADMIN y actividad; no reemplaza referral. El worker vuelve a autorizar cada intento y descarta pendientes orgánicos al deshabilitar la excepción, conservando confirmados e idempotencia. El Compose principal fuerza política productiva; el override local explícito habilita pruebas con base aislada.

## Revisión de teléfonos duplicados

Las rutas de coincidencias y pendientes, los permisos por vendedor y el nuevo `reviewToken` del alta manual se describen en [Revisión de teléfonos duplicados](duplicate-review.md). Las landing conservan su contrato público mínimo e idempotente.
