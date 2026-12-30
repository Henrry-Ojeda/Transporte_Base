<#
.SYNOPSIS
  Registra una Tarea Programada diaria en Windows para descargar los respaldos de PROD en esta laptop.
  Ejecutar una sola vez en cualquier laptop Windows donde se deseen recibir los respaldos automáticos.
#>
param(
  [string]$HoraDiaria = "08:00",
  [string]$NombreTarea = "TrazaLac-Backup-PROD-Diario"
)

$ErrorActionPreference = "Stop"
$scriptPath = Join-Path $PSScriptRoot "Descargar-Backups-PROD.ps1"
if (-not (Test-Path -LiteralPath $scriptPath)) {
  throw "No se encontró $scriptPath"
}

$action = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$scriptPath`""
$trigger = New-ScheduledTaskTrigger -Daily -At $HoraDiaria
$settings = New-ScheduledTaskSettingsSet `
  -StartWhenAvailable `
  -AllowStartIfOnBatteries `
  -DontStopIfGoingOnBatteries `
  -ExecutionTimeLimit (New-TimeSpan -Hours 1) `
  -RestartCount 3 `
  -RestartInterval (New-TimeSpan -Minutes 15)

Register-ScheduledTask `
  -TaskName $NombreTarea `
  -Action $action `
  -Trigger $trigger `
  -Settings $settings `
  -Description "Descarga automática diaria con verificación SHA-256 de respaldos SQL Server PROD de TrazaLac desde VPS Contabo." `
  -Force | Out-Null

Write-Host "[OK] Tarea programada '$NombreTarea' instalada diariamente a las $HoraDiaria (StartWhenAvailable + 3 reintentos cada 15 min si no había internet)." -ForegroundColor Green
