# Verificación de pipeline mensual y No interesa

Implementación local verificada el 28/12/2026. [Contrato y publicación controlada](pipeline-periods.md).

## Resultados

| Control ejecutado | Resultado |
| --- | --- |
| `pnpm -C backend test -- --runInBand` | 24 suites, 171 pruebas aprobadas. Se usó una caché temporal propia y Python con pypdf para las pruebas PDF existentes. |
| `pnpm -C backend test:e2e -- --runInBand` / mismo ejecutor Jest con entorno aislado | Corrida final completa: 9 suites, 117 pruebas aprobadas; ninguna omitida. |
| `pnpm -C backend lint` | Aprobado; conserva cuatro advertencias anteriores en import-jobs.spec.ts y crm.e2e-spec.ts. |
| `pnpm -C frontend lint` | Aprobado sin advertencias nuevas. |
| `pnpm -C backend typecheck` y `pnpm -C frontend typecheck` | Aprobados. |
| `pnpm -C backend format:check` y `pnpm -C frontend format:check` | Aprobados. |
| `pnpm -C backend build` y `pnpm -C frontend build` | Aprobados. |
| `pnpm -C backend prisma:generate` y `pnpm -C backend exec prisma validate` | Cliente 6.19.3 generado y esquema válido. |
| `pnpm -C backend exec prisma migrate deploy` | Aplicación desde cero en PostgreSQL local descartable, sin usar el DATABASE_URL habitual. |
| Actualización de un esquema previo poblado | Aprobada en la suite nueva: conserva el lead, versión, fechas, movimientos, notas, tareas y reporte guardado. |
| Inicialización por lotes | Simulación sin escrituras, repetición sin duplicados, continuación 5+5+2 y rollback del lote al intentar finalizar con datos pendientes. No agrega meses originales a leads ya reactivados. |
| `pnpm -C frontend exec node scripts/verify-crm-profile.mjs` | Aprobado: perfil real, aislamiento de identidad, errores de red, cancelación y doble envío. |
| `docker compose --env-file .env.example config --quiet` | Configuración válida. |
| `node --check backend/scripts/pipeline-periods.cjs` y Prettier del script | Aprobados. |
| `git diff --check` y revisión del diff | Sin errores de whitespace ni cambios en secretos, lockfiles o migraciones anteriores. |

La corrida completa final de integración duró 151,758 segundos. Incluye las 17 pruebas nuevas de pipeline/migración y las regresiones de CRM, reportes, importaciones, cuentas e integraciones. Los errores registrados deliberadamente por las pruebas de recuperación YCloud no son fallos de la suite.

## Comprobación funcional

La suite usa exclusivamente localhost/starter_test y esquemas aleatorios descartables. Comprueba aislamiento por vendedor en perfil, búsqueda, conteos, pipeline y reactivación; mantiene restringida a ADMIN la clasificación masiva. Verifica reactivación concurrente, las seis etapas, restricciones de Venta, responsables requeridos, No interesa fuera de carga de reparto, zona horaria, historial incompleto y paginación con 1000 leads sintéticos.

La revisión manual en navegador se hizo con otro esquema sintético y servicios locales temporales. Se observó Histórico en la tabla; desde el perfil se reactivó un Cotizado y apareció en Cotizado del mes actual. Luego pasó a Venta y el pipeline anterior conservó Cotizado, con transiciones deshabilitadas. No interesa recibió otro lead sin perderlo. Se verificó la contención del desplazamiento horizontal a 390 px y se restableció el tamaño del navegador.

El caso previo de reparto en reports.e2e-spec.ts ahora configura explícitamente modo por turnos y cursor anterior; la expectativa de versión de los reportes nuevos se actualizó a 4. La lógica de reparto existente se conserva, agregando solamente la exclusión de No interesa como No califica.

## Límites y pasos previos a producción

- No se modificó producción ni se aplicaron migraciones a la base habitual. No se cambiaron archivos .env existentes.
- La función permanece deshabilitada por defecto. Requiere esquema compatible, inicialización revisada y PIPELINE_PERIODS_ENABLED=true; el backend impide habilitar una inicialización no finalizada.
- El entorno disponible usa Node 24.13.0 y PostgreSQL 17. Los manifests advierten que Node debe ser >=24.15 y el despliegue fija Node 24.22.1/PostgreSQL 16.15. Falta repetir el ensayo con esas versiones y con un volumen equivalente al real antes de publicar.
- Docker no tenía daemon disponible: se validó Compose, pero no se construyeron ni comprobaron contenedores en ejecución. La CLI también avisó que su config.json de usuario no era legible; la validación de Compose terminó con código 0.
- No se hizo un respaldo/restauración de producción ni se midió su tiempo de bloqueo. Son condiciones del procedimiento de publicación, sujeto a autorización explícita.
- Cuando falta evidencia de una etapa al cierre de un mes anterior, se muestra Sin historial verificable. La migración no inventa valores para completar ese vacío.
