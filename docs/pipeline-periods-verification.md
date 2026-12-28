# Verificación de pipeline mensual y No interesa

Implementación local verificada el 28/12/2026. [Contrato y publicación controlada](pipeline-periods.md).

## Ensayo final del despliegue con Docker

Se repitió la verificación con **Node 24.22.1 y PostgreSQL 16.15**, las versiones fijadas para producción. Se usaron exclusivamente contenedores locales, un remoto Git local y **50.003 leads sintéticos** (50.000 de volumen y tres casos funcionales). No se abrió SSH ni se consultó el dominio de producción.

- `bash scripts/verify-pipeline-deploy.sh`: aprobado de extremo a extremo sobre una copia del commit anterior de main. Compiló imágenes reales, aplicó las dos migraciones y recorrió todos los lotes de inicialización.
- Restauró el dump en una base temporal y concilió conteos/fingerprints de las 28 tablas previas; comprobó después la conservación de las tablas comerciales con el esquema nuevo de 30 tablas.
- Rechazó migraciones sin autorización y falta de espacio antes del mantenimiento. Ante un fallo provocado de restauración, recuperó los contenedores originales sin ejecutar sus dependencias de migración.
- Detectó exactamente un historial incompleto, mantuvo la función deshabilitada y recuperó el servicio compatible. El recorrido de respaldo, restauración, backfill y recuperación demoró 129 segundos. El reintento autorizado con reconocimiento explícito demoró 79 segundos; estos valores locales no predicen la duración en el VPS.
- Comprobó reactivación por vendedor asignado, aislamiento frente a otro vendedor, Cotizado conservado en el mes anterior después de Venta, No interesa y acceso por el BFF real de Next.js. Conservó notas, tareas y el reporte anterior de cálculo v3. La consulta paginada sobre 50.003 leads demoró 1118 ms en esa corrida.
- Verificó API/web saludables, Node 24.22.1 y usuario no root en ambos contenedores. Un despliegue posterior conservó la activación; la deshabilitación compatible conservó exactamente el inventario de la base.
- `pnpm test --runInBand`: 171 pruebas / 24 suites aprobadas en la imagen de verificación con Node 24.22.1.
- `pnpm test:e2e --runInBand`: 117 pruebas / 9 suites aprobadas contra PostgreSQL 16.15; corrida final de 110,464 segundos. La imagen descartable incluye pypdf y los scripts auxiliares de la suite; no modifica imágenes de producción.
- Formato, lint, tipos, validación Prisma y build del backend aprobados. Se conservan las cuatro advertencias de lint previas. El formato del frontend se comprueba sobre el código fuente, antes del build que regenera next-env.d.ts.
- Frontend en Node 24.22.1: build, format:check, lint:strict, typecheck y los seis verificadores existentes aprobados (followups, lead-profile, avalian, crm-profile, sessions y reports). Para verificar el código fuente dentro de la imagen builder se suministró su .gitignore original, excluido deliberadamente de las imágenes de producción.
- `node scripts/verify-deploy-options.mjs`: opciones Bash y PowerShell aprobadas sin invocar SSH, incluido el bootstrap que actualiza el script remoto antes de pasar opciones nuevas.

Los artefactos privados del ensayo quedan en `.next/ip_rehearsal_bxksOc/artifacts`. Los contenedores propios del ensayo se detuvieron y sus volúmenes sintéticos se conservaron. Los dumps y archivos de entorno están fuera de Git. CI repite automáticamente el ensayo con 5.003 registros sintéticos y las mismas versiones, además de las regresiones existentes.

## Correcciones detectadas por CI

El primer ensayo de despliegue de GitHub aprobó. Los controles adicionales detectaron avisos de dependencias ya presentes y un dato incorrecto del verificador BFF de reportes: enviaba CLOSED (No califica) pero esperaba una venta. El caso ahora envía PROPOSAL (Venta), manteniendo la lógica comercial y la expectativa de una venta.

Se fijó Next 16.4.5 y se agregaron resoluciones pnpm acotadas para cross-spawn 7.1.1, es-toolkit 1.53.1 y semver 7.8.6. En backend también se fijaron semver 6.3.2, effect 3.22.1 (configuración de Prisma), y las dependencias de ExcelJS uuid 11.1.1 / unzipper 0.12.5. Se conserva Prisma 6.19.3 y ExcelJS 4.4.0. Los avisos y versiones corregidas están publicados para [Next](https://github.com/advisories/GHSA-mfr8-8qww-v76h), [cross-spawn](https://github.com/advisories/GHSA-w3gc-668g-rf8f), [es-toolkit](https://github.com/advisories/GHSA-mc5p-3gj7-h877), [semver](https://github.com/advisories/GHSA-rfgr-cjwv-66j6), [effect](https://github.com/advisories/GHSA-7589-6fvf-x4pw), [uuid](https://github.com/advisories/GHSA-w5hq-g745-h8pq) y [unzipper](https://github.com/advisories/GHSA-2756-j7rr-9464).

`pnpm audit --prod --audit-level=low` aprobó en ambos paquetes sin vulnerabilidades conocidas. La generación de Prisma, el build de backend en Docker y el build del frontend con las resoluciones corregidas aprobaron. Las 28 pruebas unitarias de importación aprobaron; la importación implementada utiliza Workbook.xlsx.load y se comprobó su escritura/lectura con las dependencias nuevas, además de la disponibilidad CommonJS de uuid.v4. En Linux/Node 24.22.1 también aprobó el lector streaming de ExcelJS con las resoluciones nuevas.

## Resultados de la implementación inicial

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
- Las limitaciones iniciales de versiones y disponibilidad de Docker quedaron resueltas por el ensayo final documentado arriba. La cantidad y características exactas de los registros de producción no se inspeccionaron; 50.003 registros sintéticos constituyen el volumen probado, no una garantía de tiempos para cualquier base.
- No se hizo un respaldo/restauración de producción ni se midió su tiempo de bloqueo. El script verifica el respaldo mediante una restauración temporal antes de migrar la base activa; la primera publicación requiere una ventana de mantenimiento y autorización explícita para producción. Ver [procedimiento de despliegue](deploy-vps.md).
- Cuando falta evidencia de una etapa al cierre de un mes anterior, se muestra Sin historial verificable. La migración no inventa valores para completar ese vacío.
