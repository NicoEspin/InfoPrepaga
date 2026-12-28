[CmdletBinding()]
param(
    [switch]$AllowMigrations,
    [switch]$EnablePipelinePeriods,
    [switch]$DisablePipelinePeriods,
    [switch]$AcknowledgeIncompletePipelineHistory,
    [switch]$PrintCommand
)
if (($EnablePipelinePeriods -and (!$AllowMigrations -or $DisablePipelinePeriods)) -or ($AcknowledgeIncompletePipelineHistory -and !$EnablePipelinePeriods)) {
    throw 'EnablePipelinePeriods requiere AllowMigrations y no puede combinarse con DisablePipelinePeriods. El reconocimiento de historial requiere habilitacion explicita.'
}
# Refresh the remote script first: the installed version may predate these flags.
$deployCommand = 'cd ~/infoprepaga-crm && test "$(git branch --show-current)" = main && test -z "$(git status --porcelain)" && git pull --ff-only origin main && bash scripts/deploy.sh'
if ($AllowMigrations) { $deployCommand += ' --allow-migrations' }
if ($EnablePipelinePeriods) { $deployCommand += ' --enable-pipeline-periods' }
if ($DisablePipelinePeriods) { $deployCommand += ' --disable-pipeline-periods' }
if ($AcknowledgeIncompletePipelineHistory) { $deployCommand += ' --acknowledge-incomplete-pipeline-history' }
if ($PrintCommand) { Write-Output $deployCommand; return }
$deployKey = Join-Path $env:USERPROFILE '.ssh/infoprepaga_donweb'
ssh -t -p 5864 -o IdentitiesOnly=yes -o PreferredAuthentications=publickey `
    -i $deployKey deploy@149.50.143.145 $deployCommand
exit $LASTEXITCODE
