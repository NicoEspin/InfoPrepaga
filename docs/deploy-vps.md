# Actualizar InfoPrepaga en el VPS

El script siempre publica origin/main por fast-forward y exige un checkout limpio con .env. No cambia el volumen de PostgreSQL ni ejecuta seeds. El wrapper PowerShell actualiza primero el script remoto, de modo que una versión antigua del servidor pueda recibir las opciones nuevas.

## Actualizaciones habituales

Desde el checkout local actualizado de main:

```powershell
.\scripts\deploy.ps1
```

Este modo compila antes de reemplazar servicios y rechaza migraciones pendientes. Conserva el estado de PIPELINE_PERIODS_ENABLED del .env del servidor. No es necesario repetir la activación del pipeline en despliegues posteriores.

Para inspeccionar el comando sin abrir una conexión SSH:

```powershell
.\scripts\deploy.ps1 -AllowMigrations -EnablePipelinePeriods -PrintCommand
```

En el VPS, actualizar el checkout limpio antes de usar opciones nuevas:

```bash
cd ~/infoprepaga-crm
git status --short
git pull --ff-only origin main
bash scripts/deploy.sh
```

La llave, destino y puerto SSH habituales siguen en scripts/deploy.ps1. Las solicitudes de frase de paso o sudo se completan en la terminal. El .env permanece privado, fuera de Git.

## Primera publicación de pipeline mensual

Tras revisar y autorizar las migraciones de esta versión:

```powershell
.\scripts\deploy.ps1 -AllowMigrations -EnablePipelinePeriods
```

Equivalente en el VPS: `bash scripts/deploy.sh --allow-migrations --enable-pipeline-periods`.

La secuencia es:

1. Bloquear despliegues simultáneos, validar main/checkout/Compose y compilar las imágenes sin detener la aplicación.
2. Comprobar PostgreSQL y espacio disponible para una restauración desechable. Se reserva margen de cuatro veces el tamaño de la base más 256 MiB en el almacenamiento de PostgreSQL, y dos veces más 64 MiB donde se guarda el dump. No detener servicios si no puede comprobarse ese margen.
3. Abrir una ventana de mantenimiento: detener API y web de forma controlada, para estabilizar las escrituras mientras se verifica la conservación de los datos.
4. Capturar conteos y fingerprints de las tablas del esquema configurado; generar un dump privado en ~/infoprepaga-backups; restaurarlo en una base temporal del mismo servidor PostgreSQL. La base temporal usa nombre generado, se restringe a su propietario antes de cargar registros y nunca sustituye la base activa.
5. Comparar los conteos y fingerprints de todas las tablas restauradas. Si falla la restauración o conciliación, no ejecutar migraciones y reiniciar los contenedores originales sin volver a ejecutar el servicio migrate.
6. Aplicar las migraciones revisadas y ejecutar el inicializador por todos los lotes: `--all --apply --finalize`. Si hay historial incompleto sin reconocer, detener la activación.
7. Conciliar otra vez los registros comerciales anteriores. Solo se excluyen del contraste posterior los metadatos de Prisma y las dos tablas derivadas del pipeline, que cambian deliberadamente durante su preparación.
8. Levantar API y web con la función habilitada, esperar salud de contenedores y HTTP 200 del endpoint HTTPS público. Solo entonces guardar PIPELINE_PERIODS_ENABLED=true en .env mediante reemplazo atómico, conservando las demás líneas y permisos.

La ventana de mantenimiento abarca respaldo, restauración, migración, inicialización y arranque. No es una publicación sin interrupciones: coordinar el horario y prever indisponibilidad temporal de la web y endpoints de integraciones. La duración depende del volumen y de la capacidad del servidor.

### Historial incompleto

El script no inventa etapas anteriores a su registro comercial. Si encuentra casos sin evidencia, informa las cantidades y vuelve a servir la versión compatible, sin activar la función nueva. Las migraciones y lotes completados se conservan y pueden reintentarse.

Para consultar el resumen, sin cambiar registros:

```bash
sudo docker compose --env-file .env -f compose.yaml run --rm --no-deps -T migrate node scripts/pipeline-periods.cjs
```

Una vez revisada y aceptada la presentación de esos casos como Sin historial verificable, usar:

```powershell
.\scripts\deploy.ps1 -AllowMigrations -EnablePipelinePeriods -AcknowledgeIncompletePipelineHistory
```

No se agrega ese reconocimiento automáticamente. Habilitar antes de finalizar la inicialización sigue bloqueado por el backend.

## Deshabilitación compatible

```powershell
.\scripts\deploy.ps1 -DisablePipelinePeriods
```

Desactiva la función usando el código compatible, espera salud y persiste false. Conserva leads, etapas, participaciones, reportes y migraciones. No vuelve a un binario anterior que desconozca NOT_INTERESTED. En modo compatible se usan temporalmente los filtros mensuales anteriores; las reactivaciones permanecen guardadas.

## Si falla

El error identifica la fase. Antes de aplicar migraciones, se intenta recuperar los contenedores originales sin sus dependencias de migración. Después de una migración completada, se intenta servir las imágenes compatibles con el .env anterior; no se revierte ni restaura automáticamente la base activa. Si el propio servicio no recupera salud, se informa que hace falta intervención.

Los dumps se conservan. Solo se elimina una base temporal que el propio proceso logró crear, con prefijo validado y distinta de POSTGRES_DB. Si su limpieza falla, se informa su nombre para revisión manual.

```bash
cd ~/infoprepaga-crm
sudo docker compose --env-file .env -f compose.yaml ps -a
sudo docker compose --env-file .env -f compose.yaml logs --no-color --tail=100 api web
```

El checkout puede haber avanzado antes del error. Revisar la causa y repetir el comando autorizado; la inicialización es idempotente. No usar reset, seeds ni down -v para corregir un despliegue.

## Ensayo aislado

`bash scripts/verify-pipeline-deploy.sh` usa un remoto Git local, un proyecto Docker de nombre único, starter_test y datos sintéticos. No hace SSH ni solicitudes al dominio de producción. Prueba actualización desde el commit anterior, restauración, conciliación, permisos, recuperación de fallos, activación, repetición y deshabilitación. El volumen sintético se conserva al detener el ensayo. Los artefactos privados quedan bajo .next/ip_rehearsal_*/artifacts; no publicar dumps ni .env.

`node scripts/verify-deploy-options.mjs` comprueba las opciones Bash/PowerShell sin invocar SSH. CI repite el ensayo Docker con 5000 leads y las versiones de producción.
