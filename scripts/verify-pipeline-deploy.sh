#!/usr/bin/env bash
# Entirely local: a private Git remote, unique Compose project and synthetic starter_test.
set -Eeuo pipefail
root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
umask 077
mkdir -p "$root/.next"
run_root=$(mktemp -d "$root/.next/ip_rehearsal_XXXXXX")
project="ip_rehearsal_$(date +%s)_${RANDOM}"
export COMPOSE_PROJECT_NAME=$project DEPLOY_REHEARSAL=true
export DEPLOY_HEALTH_URL=http://127.0.0.1:3330/api/health
export DEPLOY_REHEARSAL_ARTIFACT_DIR="$run_root/artifacts"
export REHEARSAL_LEADS="${REHEARSAL_LEADS:-50000}"
mkdir -p "$run_root/checkout" "$run_root/artifacts" "$run_root/bin"
checkout="$run_root/checkout"
origin_dir=$(mktemp -d "${TMPDIR:-/tmp}/ip_origin_XXXXXX")
export GIT_CONFIG_COUNT=3
export GIT_CONFIG_KEY_0=safe.directory GIT_CONFIG_VALUE_0="$root"
export GIT_CONFIG_KEY_1=safe.directory GIT_CONFIG_VALUE_1="$checkout"
export GIT_CONFIG_KEY_2=safe.directory GIT_CONFIG_VALUE_2="$origin_dir"
printf 'Proyecto aislado: %s\nArtefactos privados: %s\n' "$project" "$run_root"
git -C "$root" archive "${PIPELINE_BASELINE_REF:-1bd68a1}" | tar -x -C "$checkout"
git init --bare "$origin_dir" >/dev/null
git -C "$checkout" init -b main >/dev/null
git -C "$checkout" config user.email rehearsal@example.test
git -C "$checkout" config user.name 'Synthetic deployment rehearsal'
git -C "$checkout" add .
git -C "$checkout" commit -qm 'Synthetic legacy release'
git -C "$checkout" remote add origin "$origin_dir"
git -C "$checkout" push -qu origin main
cat > "$checkout/.env" <<'ENV'
POSTGRES_USER=crm_test
POSTGRES_DB=starter_test
POSTGRES_PASSWORD=synthetic-rehearsal-only
DATABASE_URL=postgresql://crm_test:synthetic-rehearsal-only@postgres:5432/starter_test?schema=public
JWT_ACCESS_SECRET=synthetic-rehearsal-token-secret-2026-only
APP_ORIGIN=http://127.0.0.1:3330
WEB_PORT=3330
PIPELINE_PERIODS_ENABLED=false
ENV
cd "$checkout"
compose=(docker compose --env-file .env -f compose.yaml)
cleanup() {
  local result=$?
  trap - EXIT
  set +e
  if (( result != 0 )); then
    printf 'REHEARSAL FAILED: %s; diagnostic tails follow\n' "$result" >&2
    for log in "$run_root"/artifacts/*.log; do [[ ! -f "$log" ]] || { printf '%s\n' "$log" >&2; tail -22 "$log" >&2; }; done
    "${compose[@]}" ps -a >&2
  fi
  "${compose[@]}" down --remove-orphans
  printf 'Volumen sintetico conservado, proyecto %s; no se eliminaron volumenes existentes.\n' "$project"
  exit "$result"
}
trap cleanup EXIT
"${compose[@]}" config --quiet
"${compose[@]}" build migrate api web
"${compose[@]}" up -d --no-build --wait postgres
"${compose[@]}" run --rm --no-deps -T migrate
"${compose[@]}" run --rm --no-deps -T -e DEPLOY_REHEARSAL=true -e "REHEARSAL_LEADS=$REHEARSAL_LEADS" migrate node - seed < "$root/scripts/pipeline-deploy-fixture.cjs"
"${compose[@]}" up -d --no-deps --no-build --wait --wait-timeout 180 api web
# On WSL without mirrored networking, use the Windows curl client for the same loopback endpoint.
real_curl=$(command -v curl)
if ! curl -fsS --max-time 5 "$DEPLOY_HEALTH_URL" >/dev/null 2>&1 && [[ -x /mnt/c/Windows/System32/curl.exe ]]; then
  printf '#!/usr/bin/env bash\nexec /mnt/c/Windows/System32/curl.exe "$@"\n' > "$run_root/bin/curl"
  chmod +x "$run_root/bin/curl"
  export PATH="$run_root/bin:$PATH"
fi
curl -fsS --max-time 10 "$DEPLOY_HEALTH_URL" >/dev/null
# Overlay only this release's changes on the legacy fixture, preserving its local remote.
for area in backend frontend; do
  git -C "$root" archive HEAD "$area" | tar -x -C "$checkout"
done
for file in scripts/deploy.sh scripts/deploy.ps1 backend/scripts/pipeline-periods.cjs backend/scripts/deploy-inventory.cjs; do
  mkdir -p "$(dirname "$checkout/$file")"; cp "$root/$file" "$checkout/$file"
done
cp "$root/compose.yaml" "$checkout/compose.yaml"
git add backend frontend scripts/deploy.sh scripts/deploy.ps1 compose.yaml
git commit -qm 'Synthetic pipeline release'
git push -q origin main
printf 'CHECK: legacy stack and health ready\n'
# Refuse pending migrations without touching the running services.
if bash scripts/deploy.sh > "$run_root/artifacts/no-authorization.log" 2>&1; then printf 'Expected pending-migration refusal\n' >&2; exit 1; fi
grep -q "have not yet been applied" "$run_root/artifacts/no-authorization.log"
curl -fsS --max-time 10 "$DEPLOY_HEALTH_URL" >/dev/null
printf 'CHECK: pending migrations refused; old health ready\n'
# Fail disk preflight before stopping the original services.
real_docker=$(command -v docker)
printf '#!/usr/bin/env bash\ncase "$*" in *"pg_database_size"*) printf "90000000000000\\n"; exit 0;; esac\nexec %q "$@"\n' "$real_docker" > "$run_root/bin/docker"
chmod +x "$run_root/bin/docker"
if PATH="$run_root/bin:$PATH" bash scripts/deploy.sh --allow-migrations > "$run_root/artifacts/capacity.log" 2>&1; then printf 'Expected capacity refusal\n' >&2; exit 1; fi
rm -- "$run_root/bin/docker"
grep -q 'Espacio libre insuficiente' "$run_root/artifacts/capacity.log"
curl -fsS --max-time 10 "$DEPLOY_HEALTH_URL" >/dev/null
printf 'CHECK: insufficient capacity refused before maintenance\n'
# Inject a restore command failure through a test-only CLI wrapper, never the production script.
real_docker=$(command -v docker)
printf '#!/usr/bin/env bash\ncase "$*" in *"pg_restore --exit-on-error"*) exit 66;; esac\nexec %q "$@"\n' "$real_docker" > "$run_root/bin/docker"
chmod +x "$run_root/bin/docker"
if PATH="$run_root/bin:$PATH" bash scripts/deploy.sh --allow-migrations > "$run_root/artifacts/restore-failure.log" 2>&1; then printf 'Expected restore refusal\n' >&2; exit 1; fi
# Remove only the test wrapper; never any database or volume.
rm -- "$run_root/bin/docker"
grep -q "codigo 66" "$run_root/artifacts/restore-failure.log"
curl -fsS --max-time 10 "$DEPLOY_HEALTH_URL" >/dev/null
printf 'CHECK: restore failure recovered; old health ready\n'
initial_started=$(date +%s)
if bash scripts/deploy.sh --allow-migrations --enable-pipeline-periods > "$run_root/artifacts/incomplete-history.log" 2>&1; then printf 'Expected incomplete-history refusal\n' >&2; exit 1; fi
grep -q "Cannot finalize: 0 missing periods, 1 unknown stages" "$run_root/artifacts/incomplete-history.log"
printf '%s\n' "$(( $(date +%s) - initial_started ))" > "$run_root/artifacts/initialization-and-recovery-seconds.txt"
curl -fsS --max-time 10 "$DEPLOY_HEALTH_URL" >/dev/null
printf 'CHECK: incomplete history refused; compatible health ready; elapsed %ss\n' "$(( $(date +%s) - initial_started ))"
"${compose[@]}" run --rm --no-deps -T -e DEPLOY_REHEARSAL=true -e CORS_ORIGIN=http://127.0.0.1:3330 migrate node - off < "$root/scripts/pipeline-deploy-fixture.cjs"
start=$(date +%s)
bash scripts/deploy.sh --allow-migrations --enable-pipeline-periods --acknowledge-incomplete-pipeline-history > "$run_root/artifacts/enable.log" 2>&1
elapsed=$(( $(date +%s) - start ))
printf '%s\n' "$elapsed" > "$run_root/artifacts/activation-seconds.txt"
grep -qx 'PIPELINE_PERIODS_ENABLED=true' .env
"${compose[@]}" run --rm --no-deps -T -e DEPLOY_REHEARSAL=true -e CORS_ORIGIN=http://127.0.0.1:3330 migrate node - verify < "$root/scripts/pipeline-deploy-fixture.cjs" | tee "$run_root/artifacts/runtime.json"
# Both production containers must run as the existing non-root user.
"${compose[@]}" exec -T api node -e 'if(process.getuid()===0||process.version!=="v24.22.1")process.exit(1)'
"${compose[@]}" exec -T web node -e 'if(process.getuid()===0||process.version!=="v24.22.1")process.exit(1)'
# A normal subsequent deploy must preserve activation without re-supplying the enable flag.
bash scripts/deploy.sh > "$run_root/artifacts/repeat.log" 2>&1
grep -qx 'PIPELINE_PERIODS_ENABLED=true' .env
before_disable=$("${compose[@]}" run --rm --no-deps -T migrate node scripts/deploy-inventory.cjs)
bash scripts/deploy.sh --disable-pipeline-periods > "$run_root/artifacts/disable.log" 2>&1
grep -qx 'PIPELINE_PERIODS_ENABLED=false' .env
"${compose[@]}" run --rm --no-deps -T migrate node scripts/deploy-inventory.cjs "--compare=$before_disable"
"${compose[@]}" run --rm --no-deps -T -e DEPLOY_REHEARSAL=true -e CORS_ORIGIN=http://127.0.0.1:3330 migrate node - off < "$root/scripts/pipeline-deploy-fixture.cjs"
printf 'PASS: legacy upgrade, restore, reconciliation, failure recovery, activation, repeat deploy and compatible disable; %s synthetic leads; activation %ss.\n' "$REHEARSAL_LEADS" "$elapsed" | tee "$run_root/artifacts/result.txt"
