#!/usr/bin/env bash
set -Eeuo pipefail

main() {
  local allow_migrations=false enable_pipeline=false disable_pipeline=false acknowledge_history=false
  for option in "$@"; do
    case "$option" in
      --allow-migrations) allow_migrations=true ;;
      --enable-pipeline-periods) enable_pipeline=true ;;
      --disable-pipeline-periods) disable_pipeline=true ;;
      --acknowledge-incomplete-pipeline-history) acknowledge_history=true ;;
      -h|--help)
        printf 'Uso: bash scripts/deploy.sh [--allow-migrations] [--enable-pipeline-periods | --disable-pipeline-periods] [--acknowledge-incomplete-pipeline-history]\n'
        return 0 ;;
      *) printf 'Opcion desconocida: %s\n' "$option" >&2; return 2 ;;
    esac
  done
  if [[ "$enable_pipeline" == true && ( "$allow_migrations" != true || "$disable_pipeline" == true ) ]] || [[ "$acknowledge_history" == true && "$enable_pipeline" != true ]]; then
    printf 'Habilitar pipeline requiere --allow-migrations y es incompatible con deshabilitarlo. El reconocimiento de historial requiere habilitacion explicita.\n' >&2
    return 2
  fi
  cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
  local phase='validar el checkout' controller_pid=$BASHPID maintenance=false migrated=false restore_created=false restore_db='' env_tmp=''
  local lock_file branch changes target baseline='' backup='' backup_dir
  lock_file=$(git rev-parse --git-path infoprepaga-deploy.lock)
  exec 9>"$lock_file"
  if ! flock -n 9; then printf 'Ya hay un despliegue en curso.\n' >&2; return 1; fi
  branch=$(git branch --show-current)
  changes=$(git status --porcelain)
  if [[ "$branch" != main || -n "$changes" || ! -f .env ]]; then
    printf 'El checkout debe estar en main, limpio y con su archivo .env.\n' >&2; return 1
  fi
  # The persisted .env is authoritative; CLI flags override only this invocation.
  unset PIPELINE_PERIODS_ENABLED
  local -a docker=(docker)
  if ! docker info >/dev/null 2>&1; then docker=(sudo docker); fi
  local -a compose=("${docker[@]}" compose --env-file .env -f compose.yaml)
  local health_url='https://crm.infoprepaga.com.ar/api/health'
  backup_dir="$HOME/infoprepaga-backups"
  if [[ "${DEPLOY_REHEARSAL:-false}" == true ]]; then
    if [[ ! "${COMPOSE_PROJECT_NAME:-}" =~ ^ip_rehearsal_[a-z0-9_]+$ ]] || ! grep -qx 'POSTGRES_DB=starter_test' .env || [[ ! "${DEPLOY_HEALTH_URL:-}" =~ ^http://127\.0\.0\.1:[0-9]+/api/health$ ]] || [[ ! "$(git remote get-url origin)" =~ ^(/|file://) ]]; then
      printf 'El ensayo requiere proyecto aislado, starter_test, remoto local y health check de loopback.\n' >&2; return 1
    fi
    health_url=$DEPLOY_HEALTH_URL
    backup_dir="${DEPLOY_REHEARSAL_ARTIFACT_DIR:?Missing private rehearsal artifact directory}"
  elif [[ -n "${DEPLOY_HEALTH_URL:-}" ]]; then
    printf 'No se permite reemplazar el health check de produccion fuera de un ensayo aislado.\n' >&2; return 1
  fi
  drop_restore() {
    if [[ "$restore_created" == true && "$restore_db" =~ ^ip_restore_[0-9_]+$ ]]; then
      if ! "${compose[@]}" exec -T postgres sh -eu -c '[ "$POSTGRES_DB" != "$1" ]; dropdb -U "$POSTGRES_USER" "$1"' sh "$restore_db"; then
        printf 'No se pudo retirar la base temporal %s; revisar su limpieza manualmente.\n' "$restore_db" >&2
        return 1
      fi
      restore_created=false
    fi
  }
  on_failure() {
    local code=$1
    trap - ERR INT TERM
    if [[ "$BASHPID" != "$controller_pid" ]]; then exit "$code"; fi
    set +e
    printf 'Fallo al %s (codigo %s). No se revertira la base activa automaticamente.\n' "$phase" "$code" >&2
    if [[ -n "$backup" ]]; then printf 'Archivo de respaldo conservado: %s\n' "$backup" >&2; fi
    drop_restore
    if [[ -n "$env_tmp" ]]; then rm -f -- "$env_tmp"; fi
    if [[ "$maintenance" == true ]]; then
      if [[ "$migrated" == true ]]; then
        printf 'Reintentando servicios con la version compatible y la configuracion anterior.\n' >&2
        "${compose[@]}" up -d --no-deps --no-build --wait --wait-timeout 180 api web || printf 'Los servicios requieren intervencion; no se revertira la base automaticamente.\n' >&2
      else
        "${compose[@]}" restart --no-deps -t 90 api web || printf 'Revisar servicios originales antes de reintentar.\n' >&2
        curl -fsS --max-time 10 --retry 30 --retry-all-errors --retry-max-time 120 --retry-delay 2 --output /dev/null "$health_url" || printf 'La recuperacion no confirmo salud publica; requiere intervencion.\n' >&2
      fi
    fi
    exit "$code"
  }
  trap 'on_failure $?' ERR
  trap 'on_failure 130' INT
  trap 'on_failure 143' TERM

  phase='actualizar el codigo desde origin/main'
  git fetch origin main
  target=$(git rev-parse FETCH_HEAD)
  if ! git merge-base --is-ancestor HEAD "$target"; then printf 'El checkout contiene commits fuera de origin/main.\n' >&2; false; fi
  git merge --ff-only "$target"
  git log -1 --oneline
  phase='validar Compose'
  "${compose[@]}" config --quiet
  phase='compilar las imagenes'
  "${compose[@]}" build migrate api web
  phase='comprobar PostgreSQL'
  "${compose[@]}" exec -T postgres sh -eu -c 'pg_isready -U "$POSTGRES_USER" -d "$POSTGRES_DB"'

  if [[ "$allow_migrations" == true ]]; then
    phase='comprobar espacio libre para respaldo y restauracion'
    umask 077
    mkdir -p -- "$backup_dir"
    local source_bytes pg_df backup_df pg_fs pg_total pg_used pg_available pg_rest host_fs host_total host_used host_available host_rest
    source_bytes=$("${compose[@]}" exec -T postgres sh -eu -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Atc "SELECT pg_database_size(current_database())"')
    pg_df=$("${compose[@]}" exec -T postgres sh -eu -c 'df -Pk "$PGDATA" | tail -n 1')
    backup_df=$(df -Pk "$backup_dir" | tail -n 1)
    read -r pg_fs pg_total pg_used pg_available pg_rest <<< "$pg_df"
    read -r host_fs host_total host_used host_available host_rest <<< "$backup_df"
    if [[ ! "$source_bytes" =~ ^[0-9]+$ || ! "$pg_available" =~ ^[0-9]+$ || ! "$host_available" =~ ^[0-9]+$ ]]; then
      printf 'No se pudo confirmar el espacio libre.\n' >&2; false
    fi
    if (( pg_available < (source_bytes * 4 + 1023) / 1024 + 262144 || host_available < (source_bytes * 2 + 1023) / 1024 + 65536 )); then
      printf 'Espacio libre insuficiente para ensayar una restauracion sin arriesgar la base activa.\n' >&2; false
    fi
    printf 'Espacio verificado; base de origen: %s bytes.\n' "$source_bytes"
    printf 'Ventana de mantenimiento: API y web se detendran durante respaldo, restauracion, migraciones e inicializacion.\n'
    maintenance=true
    phase='detener escrituras de la aplicacion'
    "${compose[@]}" stop -t 90 api web
    phase='registrar el inventario de datos'
    baseline=$("${compose[@]}" run --rm --no-deps -T migrate node scripts/deploy-inventory.cjs)
    phase='respaldar PostgreSQL'
    umask 077
    mkdir -p -- "$backup_dir"
    backup=$(mktemp --suffix=.dump "$backup_dir/pre-deploy-$(date -u +%Y%m%dT%H%M%SZ)-XXXXXX")
    "${compose[@]}" exec -T postgres sh -eu -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > "$backup"
    "${compose[@]}" exec -T postgres pg_restore --list < "$backup" > /dev/null
    phase='restaurar y conciliar el respaldo en una base temporal'
    restore_db="ip_restore_$(date -u +%Y%m%d%H%M%S)_${BASHPID}_${RANDOM}"
    "${compose[@]}" exec -T postgres sh -eu -c '[ "$POSTGRES_DB" != "$1" ]; createdb -U "$POSTGRES_USER" "$1"' sh "$restore_db"
    restore_created=true
    # Close access before restoring any confidential records into the disposable DB.
    "${compose[@]}" exec -T postgres sh -eu -c 'psql -U "$POSTGRES_USER" -d postgres -v ON_ERROR_STOP=1 -c "REVOKE ALL ON DATABASE \"$1\" FROM PUBLIC"' sh "$restore_db"
    "${compose[@]}" exec -T postgres sh -eu -c 'pg_restore --exit-on-error --no-owner -U "$POSTGRES_USER" -d "$1"' sh "$restore_db" < "$backup"
    "${compose[@]}" run --rm --no-deps -T -e "DEPLOY_VERIFY_DATABASE=$restore_db" migrate node scripts/deploy-inventory.cjs "--compare=$baseline"
    drop_restore
    printf 'Respaldo restaurado y conciliado: %s\n' "$backup"
    phase='aplicar migraciones revisadas'
    "${compose[@]}" run --rm --no-deps -T migrate
    migrated=true
  else
    phase='comprobar que no haya migraciones pendientes'
    "${compose[@]}" run --rm --no-deps -T migrate pnpm exec prisma migrate status
  fi

  if [[ "$enable_pipeline" == true ]]; then
    phase='inicializar y verificar todas las participaciones del pipeline'
    local -a initialize=(node scripts/pipeline-periods.cjs --all --apply --finalize)
    if [[ "$acknowledge_history" == true ]]; then initialize+=(--acknowledge-incomplete-history); fi
    "${compose[@]}" run --rm --no-deps -T migrate "${initialize[@]}"
    phase='conciliar los registros comerciales anteriores'
    "${compose[@]}" run --rm --no-deps -T migrate node scripts/deploy-inventory.cjs "--compare=$baseline" --allow-migrations
  fi

  phase='actualizar y esperar API y web'
  if [[ "$enable_pipeline" == true ]]; then
    PIPELINE_PERIODS_ENABLED=true "${compose[@]}" up -d --no-deps --no-build --wait --wait-timeout 180 api web
  elif [[ "$disable_pipeline" == true ]]; then
    PIPELINE_PERIODS_ENABLED=false "${compose[@]}" up -d --no-deps --no-build --wait --wait-timeout 180 api web
  else
    "${compose[@]}" up -d --no-deps --no-build --wait --wait-timeout 180 api web
  fi
  "${compose[@]}" ps -a
  phase='verificar el endpoint de salud'
  local http_status
  http_status=$(curl -fsS --max-time 10 --retry 3 --retry-all-errors --retry-max-time 40 --output /dev/null --write-out '%{http_code}' "$health_url")
  if [[ "$http_status" != 200 ]]; then printf 'Health check: HTTP %s.\n' "$http_status" >&2; false; fi

  if [[ "$enable_pipeline" == true || "$disable_pipeline" == true ]]; then
    phase='persistir la activacion confirmada sin cambiar los demas secretos'
    local pipeline_value=false
    if [[ "$enable_pipeline" == true ]]; then pipeline_value=true; fi
    env_tmp=$(mktemp .env.pipeline-XXXXXX)
    cp -p -- .env "$env_tmp"
    awk '!/^[[:space:]]*(export[[:space:]]+)?PIPELINE_PERIODS_ENABLED[[:space:]]*=/' .env > "$env_tmp"
    printf '\nPIPELINE_PERIODS_ENABLED=%s\n' "$pipeline_value" >> "$env_tmp"
    mv -f -- "$env_tmp" .env
    env_tmp=''
  fi
  maintenance=false
  trap - ERR INT TERM
  printf 'Despliegue %s verificado. Health check: HTTP 200.\n' "${target:0:12}"
}
main "$@"
