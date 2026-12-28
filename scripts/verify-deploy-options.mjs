import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("../", import.meta.url));
const bash =
  process.env.DEPLOY_TEST_BASH ??
  (process.platform === "win32" ? "C:/Program Files/Git/bin/bash.exe" : "bash");
const powershell = process.env.DEPLOY_TEST_POWERSHELL ?? "pwsh";
function run(file, args) {
  const result = spawnSync(file, args, {
    cwd: root,
    encoding: "utf8",
    windowsHide: true,
  });
  if (result.error) throw result.error;
  return result;
}
assert.equal(run(bash, ["scripts/deploy.sh", "--help"]).status, 0);
for (const flags of [
  ["--enable-pipeline-periods"],
  [
    "--allow-migrations",
    "--enable-pipeline-periods",
    "--disable-pipeline-periods",
  ],
  ["--acknowledge-incomplete-pipeline-history"],
  ["--unknown"],
])
  assert.equal(run(bash, ["scripts/deploy.sh", ...flags]).status, 2);
const options = ["-NoProfile", "-File", "scripts/deploy.ps1", "-PrintCommand"];
const plain = run(powershell, options);
assert.equal(plain.status, 0);
assert(plain.stdout.includes("git pull --ff-only origin main"));
assert(!plain.stdout.includes("--enable-pipeline-periods"));
const enabled = run(powershell, [
  ...options,
  "-AllowMigrations",
  "-EnablePipelinePeriods",
]);
assert.equal(enabled.status, 0);
assert(enabled.stdout.includes("--allow-migrations --enable-pipeline-periods"));
const acknowledged = run(powershell, [
  ...options,
  "-AllowMigrations",
  "-EnablePipelinePeriods",
  "-AcknowledgeIncompletePipelineHistory",
]);
assert.equal(acknowledged.status, 0);
assert(
  acknowledged.stdout.includes("--acknowledge-incomplete-pipeline-history"),
);
const disabled = run(powershell, [...options, "-DisablePipelinePeriods"]);
assert.equal(disabled.status, 0);
assert(disabled.stdout.includes("--disable-pipeline-periods"));
assert.notEqual(
  run(powershell, [...options, "-EnablePipelinePeriods"]).status,
  0,
);
assert.notEqual(
  run(powershell, [...options, "-AcknowledgeIncompletePipelineHistory"]).status,
  0,
);
console.log(
  "PASS: Bash and PowerShell reject invalid deployment options and print commands without invoking SSH",
);
