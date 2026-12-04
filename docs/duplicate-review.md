# Revisar teléfonos duplicados antes de crear leads

El CRM compara el teléfono normalizado con `contactKeys`. Un correo compartido por sí solo no genera revisión. Las coincidencias incluyen todas las carteras comerciales y se presentan paginadas; Avalian y Excel mantienen sus flujos propios.

## Uso

- **Alta manual (ADMIN):** guardar abre una comparación si el teléfono ya existe. Se puede ver cada ficha, volver sin perder el formulario, cancelar o crear igualmente. El backend comprueba nuevamente las coincidencias al confirmar.
- **Landing sin coincidencias:** crea un lead y aplica la asignación habitual.
- **Landing con coincidencias:** guarda una consulta pendiente sin crear, vincular ni consumir un turno de reparto. En Leads, «Revisar consultas duplicadas» muestra un contador actualizado cada 30 segundos y al refrescar la ventana.
- **Resolver:** crear otro lead, sumar la consulta al historial de una ficha elegida o descartarla. Sumar conserva los contactos, origen, responsable, notas y tareas de la ficha; descartar conserva el recibo y su decisión.

ADMIN ve todos los pendientes. Un vendedor sólo ve consultas con al menos una coincidencia y con todas sus coincidencias asignadas a él. Los casos compartidos, sin asignar o sin coincidencias actuales quedan para ADMIN. Esta restricción se aplica también al contador y a cada resolución. Las fichas se abren con sus permisos habituales.

Cuando resuelve un vendedor, el nuevo lead queda asignado a él. Cuando resuelve ADMIN, se usa la rotación vigente, incluyendo la prioridad de leads anteriores pendientes de asignación.

## Contratos

Todas las rutas requieren sesión del backend. En el navegador usan el BFF `/api/crm`, con el mismo control de origen/CSRF existente. Los POST nuevos responden 201.

| Ruta NestJS | Entrada | Salida |
| --- | --- | --- |
| `POST /crm/phone-duplicates` (ADMIN) | `phone`, `page=1`, `pageSize=20` (máximo 100) | Página de coincidencias y `reviewToken` |
| `POST /crm/leads` (ADMIN) | Campos existentes; `reviewToken` opcional | Lead creado; 409 si hay coincidencias sin confirmación vigente |
| `GET /crm/duplicate-reviews` | `page`, `pageSize` | `items`, `total`, `page`, `pageSize`, dentro del alcance del actor |
| `GET /crm/duplicate-reviews/:id` | Paginación de coincidencias | `inquiry` y `matches`, con `reviewToken` |
| `POST /crm/duplicate-reviews/:id/resolve` | `version`, `reviewToken`, `action`: `CREATE`, `MERGE` o `DISCARD`; `leadId` sólo para `MERGE` | `id`, `reviewStatus`, `leadId`, `version` |

El token identifica teléfono, IDs, versiones y responsables actuales de las coincidencias. Cambios durante la comparación devuelven 409 y requieren actualizarla. Una consulta fuera del alcance o ya resuelta devuelve 404. El bloqueo transaccional comercial serializa recepción, asignación y resolución; una decisión simultánea no se aplica dos veces.

El contrato público de las landing sigue devolviendo únicamente `{ "ok": true }`: 201 para un envío nuevo y 200 para un reintento idéntico. Nunca revela si hubo coincidencias. Se conserva la unicidad por landing/submissionId y el 409 ante contenido distinto con el mismo ID.

## Datos y despliegue

La migración `20261204120000_landing_duplicate_review` permite `leadId` nulo y agrega `phoneKey`, `reviewStatus`, `version`, `resolvedAt` y `resolvedById`. Los recibos existentes quedan como `LEGACY` con sus vínculos intactos: no se reabren ni se reinterpretan. Los nuevos estados son `AUTO_CREATED`, `PENDING`, `CREATED`, `MERGED` y `DISCARDED`.

El recibo conserva la evidencia del envío y quién/cuándo resolvió, incluso al descartar. Crear o sumar genera un único evento `landing-inquiry` y una actividad de revisión. Las altas manuales registran `creation-reviewed` sin IDs ni cantidades de coincidencias ajenas, porque el nuevo lead puede asignarse a otro vendedor.

Prisma permanece en 6.19.3. Aplicar la migración antes de iniciar el backend nuevo y regenerar el cliente. El backend anterior no debe procesar landing después del cambio de esquema: desplegar backend/frontend coordinadamente. No revertir a una versión que presuponga `leadId` obligatorio mientras existan pendientes; respaldar y resolver la compatibilidad antes de cualquier rollback. No se aplicó esta migración a producción.

## Verificación local

Usar exclusivamente una base `starter_test` en localhost. Las pruebas crean esquemas aleatorios y los eliminan al terminar; no usan datos reales.

```powershell
$env:CRM_TEST_DATABASE_URL='postgresql://USUARIO:CLAVE@127.0.0.1:PUERTO/starter_test'
pnpm -C backend test:e2e --runInBand duplicate-review.e2e-spec
```

La suite cubre actualización con recibos históricos, confirmación manual vigente, teléfonos equivalentes y filas antiguas sin claves, paginación, alcance/contadores, reenvíos y resoluciones simultáneas, preservación de notas/tareas, asignación por actor y persistencia tras reiniciar.

Después de construir ambos paquetes, el recorrido HTTP y de navegador se ejecuta con:

```powershell
$env:CRM_RUN_DUPLICATE_UI='true'
# Si Playwright ya está disponible en un runtime externo, indicar su node_modules:
$env:CRM_UI_NODE_MODULES='RUTA_AL_NODE_MODULES_DEL_RUNTIME'
node scripts/verify-landing-integrations.mjs
```

El navegador usa Chrome y fixtures sintéticas; comprueba comparación de 12 coincidencias, apertura de fichas, Escape, conservación/cancelación del formulario, alta confirmada y las tres decisiones de landing. Las capturas de escritorio y móvil quedan en `.starter-tools/duplicate-review-*.png`. Para las pruebas de PDF existentes, seleccionar `PDF_TEST_PYTHON` si el Python del sistema no tiene `pypdf`.

### Resultado del 04/12/2026

Verificado con Node 24.22.1, pnpm 10.32.1 y PostgreSQL 17 descartable en localhost:

| Comprobación ejecutada | Resultado |
| --- | --- |
| `prisma generate` y `prisma validate` con Prisma 6.19.3 | Correctos |
| Prettier/Oxfmt sobre los archivos afectados; `lint`, `typecheck` y `build` de backend y frontend | Correctos |
| `pnpm -C backend test --runInBand` con el Python del runtime | 22 suites, 158 pruebas aprobadas |
| `pnpm -C backend test:e2e --runInBand duplicate-review.e2e-spec crm.e2e-spec` | 2 suites, 24 pruebas aprobadas, incluidas 12 nuevas |
| `node scripts/verify-landing-integrations.mjs` con `CRM_RUN_DUPLICATE_UI=true` | 81 comprobaciones HTTP y recorrido de navegador aprobados |
| `git diff --check` | Sin errores de whitespace |

La primera ejecución de PDF falló por falta de `pypdf` en el Python predeterminado; la repetición de la suite completa con `PDF_TEST_PYTHON` del runtime pasó. No se verificaron infraestructura ni datos de producción, ni se ejecutó un despliegue.
