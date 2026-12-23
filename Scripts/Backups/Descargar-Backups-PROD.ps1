<#
.SYNOPSIS
  Descarga respaldos comprimidos (.bak.gz) y manifiesto SHA256SUMS.txt de todas las bases de datos de PROD
  desde el VPS Contabo hacia esta laptop, verificando la integridad SHA-256 de cada archivo.
  Portable a cualquier laptop Windows editando backup-config.json.

.PARAMETER ConfigPath
  Ruta opcional a un archivo JSON de configuración (por defecto: backup-config.json en la misma carpeta).

.PARAMETER GenerarAhora
  Si se indica, ejecuta primero /opt/sql_server/backup_databases.sh en el VPS para generar respaldos frescos antes de descargar.
#>
param(
  [string]$ConfigPath = (Join-Path $PSScriptRoot "backup-config.json"),
  [switch]$GenerarAhora
)

$ErrorActionPreference = "Stop"

if (-not (Test-Path -LiteralPath $ConfigPath)) {
  $examplePath = Join-Path $PSScriptRoot "backup-config.example.json"
  if (Test-Path -LiteralPath $examplePath) {
    Copy-Item -LiteralPath $examplePath -Destination $ConfigPath
    Write-Host "[Backup] Se creó $ConfigPath desde la plantilla. Edita localBackupDir si deseas otra ruta." -ForegroundColor Yellow
  } else {
    throw "No se encontró el archivo de configuración: $ConfigPath"
  }
}

$cfg = Get-Content -LiteralPath $ConfigPath -Raw | ConvertFrom-Json
$vpsTarget = "$($cfg.vpsUser)@$($cfg.vpsHost)"
$localRoot = $cfg.localBackupDir
$retentionDays = if ($cfg.localRetentionDays -and [int]$cfg.localRetentionDays -gt 0) { [int]$cfg.localRetentionDays } else { 30 }

if (-not (Test-Path -LiteralPath $localRoot)) {
  New-Item -ItemType Directory -Path $localRoot -Force | Out-Null
}

$logFile = Join-Path $localRoot "descarga-backups.log"
function Write-BackupLog {
  param([string]$Message, [string]$Color = "Gray")
  $line = "[$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')] $Message"
  Add-Content -LiteralPath $logFile -Value $line -Encoding UTF8
  Write-Host $line -ForegroundColor $Color
}

$sshArgs = @("-o", "BatchMode=yes", "-o", "ConnectTimeout=15", "-o", "StrictHostKeyChecking=accept-new")
if ($cfg.sshKeyPath -and (Test-Path -LiteralPath $cfg.sshKeyPath)) {
  $sshArgs += @("-i", $cfg.sshKeyPath)
}

try {
  if ($GenerarAhora) {
    Write-BackupLog "Generando respaldo fresco en VPS ($vpsTarget)..." "Cyan"
    & ssh @sshArgs $vpsTarget "bash $($cfg.vpsBackupScript)"
    if ($LASTEXITCODE -ne 0) { throw "Falló la generación de respaldo en el VPS (exit $LASTEXITCODE)." }
  }

  Write-BackupLog "Consultando carpeta más reciente en $($cfg.vpsBackupDir)..." "Cyan"
  $latestFolder = (& ssh @sshArgs $vpsTarget "ls -1 $($cfg.vpsBackupDir) | grep -E '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' | sort | tail -n 1").Trim()
  if (-not $latestFolder) {
    throw "No se encontraron respaldos en $($cfg.vpsBackupDir). Ejecuta con -GenerarAhora."
  }

  $destFolder = Join-Path $localRoot $latestFolder
  if (-not (Test-Path -LiteralPath $destFolder)) {
    New-Item -ItemType Directory -Path $destFolder -Force | Out-Null
  }

  Write-BackupLog "Descargando respaldos del día '$latestFolder' en '$destFolder'..." "Cyan"
  & scp @sshArgs "${vpsTarget}:$($cfg.vpsBackupDir)/$latestFolder/*.bak.gz" "$destFolder\"
  if ($LASTEXITCODE -ne 0) { throw "Falló la descarga de archivos .bak.gz por SCP (exit $LASTEXITCODE)." }

  # Descargar manifiesto SHA256SUMS.txt si existe y verificar integridad local
  & scp @sshArgs "${vpsTarget}:$($cfg.vpsBackupDir)/$latestFolder/SHA256SUMS.txt" "$destFolder\" 2>$null
  $shaManifest = Join-Path $destFolder "SHA256SUMS.txt"
  $verificados = 0

  if (Test-Path -LiteralPath $shaManifest) {
    $shaLines = Get-Content -LiteralPath $shaManifest | Where-Object { $_ -and $_.Trim() -ne "" }
    foreach ($entry in $shaLines) {
      if ($entry -match '^([0-9a-fA-F]{64})\s+\*?(.+)$') {
        $expectedHash = $Matches[1].ToLowerInvariant()
        $fileName = $Matches[2].Trim()
        $localFile = Join-Path $destFolder $fileName
        if (-not (Test-Path -LiteralPath $localFile)) {
          throw "Archivo faltante según SHA256SUMS.txt: $fileName"
        }
        $actualHash = (Get-FileHash -LiteralPath $localFile -Algorithm SHA256).Hash.ToLowerInvariant()
        if ($actualHash -ne $expectedHash) {
          throw "ERROR DE INTEGRIDAD SHA-256 en $fileName (esperado $expectedHash, obtenido $actualHash)"
        }
        $verificados++
      }
    }
    Write-BackupLog "Integridad SHA-256 verificada: $verificados/$($shaLines.Count) archivos OK." "Green"
  } else {
    Write-BackupLog "Aviso: el respaldo '$latestFolder' no incluye SHA256SUMS.txt." "Yellow"
  }

  $files = Get-ChildItem -LiteralPath $destFolder -Filter "*.bak.gz"
  $totalMb = [math]::Round((($files | Measure-Object -Property Length -Sum).Sum / 1MB), 2)
  Write-BackupLog "Descarga completada: $($files.Count) bases de datos (${totalMb} MB) en $destFolder" "Green"
  $files | Select-Object Name, @{N='MB';E={[math]::Round($_.Length / 1MB, 2)}}, LastWriteTime | Format-Table -AutoSize

  # Limpieza local por retención (solo si la descarga + verificación actual fue exitosa)
  $cutoff = (Get-Date).AddDays(-$retentionDays)
  Get-ChildItem -LiteralPath $localRoot -Directory | Where-Object { $_.Name -match '^\d{4}-\d{2}-\d{2}$' -and $_.LastWriteTime -lt $cutoff } | ForEach-Object {
    Write-BackupLog "Eliminando respaldo local antiguo (> $retentionDays días): $($_.Name)" "DarkGray"
    Remove-Item -LiteralPath $_.FullName -Recurse -Force
  }

  Write-BackupLog "OK -> $destFolder" "Green"
} catch {
  Write-BackupLog "ERROR: $($_.Exception.Message)" "Red"
  throw
}
