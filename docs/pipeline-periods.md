# Pipeline mensual, descarte y reactivación

## Contrato

Con `PIPELINE_PERIODS_ENABLED=true`, cada lead puede participar en varios meses del pipeline. Se conserva un solo lead y una participación única por lead/mes. El mes actual usa America/Argentina/Buenos_Aires. Consultar un mes anterior es de solo lectura y no cambia el mes actual.

`NOT_INTERESTED` significa **No interesa** y funciona como No califica: conserva el registro, notas y tareas, permite recuperación y no cuenta como carga para el reparto. Se conservan `FOLLOW_UP=Cotizado`, `PROPOSAL=Venta` y `CLOSED=No califica`, junto con las restricciones vigentes para corregir una Venta.

El backend agrega `managementClass` a Leads y perfil: ACTIVE si el lead está clasificado ACTIVE y participa en el mes actual; HISTORICAL si queda fuera; UNCLASSIFIED si sigue pendiente de clasificación. `portfolioClass` conserva el dato persistido para compatibilidad de importaciones y clientes. Con la función habilitada, el filtro `portfolioClass` del listado usa la misma clasificación efectiva de gestión. El cambio de mes no ejecuta una reclasificación masiva ni modifica fechas originales o métricas.

`PATCH /crm/pipeline/:id/reactivate` recibe `{ version }`. ADMIN puede reactivar cualquier lead; VENDEDOR solo sus asignados. Requiere responsable comercial activo; UNCLASSIFIED debe clasificarse por el flujo administrativo existente. Se usa el mismo bloqueo comercial y control de versión que el resto de escrituras. Agrega la participación actual conservando etapa y fecha de entrada a esa etapa, deshabilita reparto automático y registra `pipeline-reactivated`. No crea un movimiento comercial, captación ni venta. Repetir con versión vigente no duplica datos; una versión obsoleta devuelve 409.

El perfil y la tabla ofrecen el selector Histórico -> En gestión. La clasificación masiva administrativa conserva sus permisos y también incorpora al mes actual al activar. El selector nuevo no permite archivar manualmente ni ampliar los demás permisos del vendedor.

`GET /crm/pipeline` mantiene paginación y filtros y agrega `periodsEnabled` y, al habilitarse, `readOnly`. La etapa proviene de la participación del mes consultado. `PATCH /crm/pipeline/:id` admite además `month` opcional para rechazar cambios desde una vista anterior. Las transiciones se aplican al mes actual, nunca a los cierres anteriores.

Ejemplo: Cotizado en noviembre -> reactivado en diciembre -> Venta en diciembre. Noviembre conserva Cotizado. Sin un historial verificable se devuelve `UNKNOWN`, visible como Sin historial verificable, sin inventar una etapa. Los datos de contacto, notas y responsable siguen siendo los del lead compartido; la fotografía mensual conserva la etapa comercial.

## Migraciones y datos existentes

Las migraciones nuevas son `20261228000000_not_interested` y `20261228001000_pipeline_participations`. No editar las anteriores. Mantener Prisma 6.19.3. La primera amplía el enum; la segunda crea tablas, índice y funciones/triggers que registran las altas y transiciones en la misma transacción, incluyendo importaciones e integraciones y escrituras de una versión compatible anterior. La migración no reescribe leads ni reportes y no realiza una carga masiva durante su aplicación.

Los triggers crean la participación original con el criterio previo: createdAt para NEW y originDate para HISTORICAL. Al activar una cartera existente incorporan el mes actual. Un cambio comercial actualiza solamente el mes actual. La eliminación administrativa del lead elimina sus participaciones por FK con cascada; no quedan registros huérfanos.

`backend/scripts/pipeline-periods.cjs` inicializa lo anterior por lotes de hasta 1000 bajo el bloqueo comercial. No agrega meses originales a contactos que ya tienen una participación verificada: una reactivación no autoriza reconstruir un mes en el que el lead nunca estuvo en gestión. Es idempotente, usa cursor por ID y no carga un .env implícito. Exige DATABASE_URL explícito. Simular primero, revisar conteos y repetir con --apply; continuar usando nextCursor en --after. Una interrupción revierte el lote y permite repetirlo. --finalize exige cero participaciones originales faltantes y marca la inicialización verificada. Los meses desconocidos o etapas anteriores al inicio comercial se informan sin incluir contactos en la salida. Para finalizar con esas limitaciones revisadas se exige --acknowledge-incomplete-history.

```powershell
# Solo en la base local/descartable seleccionada para el ensayo.
# DATABASE_URL debe estar suministrado explícitamente al proceso.
node backend/scripts/pipeline-periods.cjs --limit=500
node backend/scripts/pipeline-periods.cjs --limit=500 --apply
# Continuar con el nextCursor confirmado del lote anterior:
node backend/scripts/pipeline-periods.cjs --limit=500 --apply --after=<nextCursor>
# Al terminar y revisar el resumen completo:
node backend/scripts/pipeline-periods.cjs --apply --finalize
```

El script debe ejecutarse con las dependencias del backend disponibles. El despliegue integrado ahora recorre los lotes con --all --apply --finalize y solo habilita la función al terminar su verificación. En Compose se puede usar el servicio migrate, cuya imagen incluye scripts, pero solamente contra el destino expresamente autorizado. No ejecutar seeds ni resetear la base para inicializar esta funcionalidad.

## Publicación y reversión

El flujo integrado, los comandos y las condiciones de mantenimiento están en [despliegue del VPS](deploy-vps.md). El script realiza una restauración real desechable y conciliación antes de migrar, y conserva .env sin activar el pipeline si falla la verificación.

1. Ensayar en una copia privada autorizada o base sintética representativa: conservar IDs, cantidades, relaciones, movimientos, fechas y reportes. Medir lotes, consultas y bloqueos con el volumen real previsto. Los ensayos locales no reemplazan esta medición de producción.
2. Obtener respaldo y comprobar su restauración antes de la publicación. Obtener autorización explícita para aplicar migraciones y desplegar en producción.
3. Aplicar las migraciones aditivas y desplegar backend/frontend compatibles con `PIPELINE_PERIODS_ENABLED=false`. Mantener la versión compatible como destino de reversión. No ejecutar esta versión de backend contra el esquema antiguo.
4. Inicializar por lotes, conciliar, revisar historial incompleto y finalizar. Con el flag true el backend rechaza arrancar si `pipeline_period_state.ready` no está confirmado.
5. Habilitar el flag y verificar tabla, perfil, pipeline, reparto, importaciones y reportes. Las escrituras comerciales y la inicialización comparten el bloqueo de asignación. Definir una ventana de mantenimiento si el ensayo de volumen lo requiere.
6. Si hay problemas, deshabilitar el flag usando la versión compatible y conservar tablas/enum/datos nuevos. El modo deshabilitado restaura los criterios mensuales anteriores; las reactivaciones siguen almacenadas aunque ese filtro antiguo no las muestre. Si ya existen leads NOT_INTERESTED, la interfaz compatible sigue mostrando esa columna. No volver a un binario anterior que desconozca el enum, ni borrar participaciones o restaurar un respaldo sobre nuevas escrituras sin un procedimiento de recuperación aprobado.

Los reportes nuevos usan cálculo 4 para incluir No interesa. Las fotografías guardadas y PDF de versiones 1, 2 y 3 mantienen sus cifras, etiquetas y columnas originales. Reactivar no duplica ventas ni captación.

## Verificación reproducible

Las suites e2e solo aceptan localhost/starter_test y crean un esquema aislado por ejecución. La suite pipeline-periods requiere psql (o PSQL_BIN) y comprueba un esquema previo poblado antes de aplicar las migraciones nuevas, simulación, repetición, permisos, concurrencia, cierres mensuales, zona horaria y paginación con 1000 leads sintéticos. Ninguna prueba requiere datos reales.

Ejecutar scripts disponibles: format:check, lint, typecheck y build en ambos paquetes; test y test:e2e en backend; prisma validate y prisma:generate. Las pruebas de PDF existentes requieren Python con pypdf y pueden seleccionar PDF_TEST_PYTHON. Configurar el entorno de prueba para deshabilitar integraciones externas y no heredar placeholders inválidos del .env local. Verificar que las suites e2e se ejecuten y no queden omitidas por falta de CRM_TEST_DATABASE_URL.
