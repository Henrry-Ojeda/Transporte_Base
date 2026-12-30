<#
.SYNOPSIS
  Descarga respaldos comprimidos (.bak.gz) y manifiesto SHA256SUMS.txt de todas las bases de datos de PROD
  desde el VPS hacia carpetas organizadas localmente según backup-config.json, verificando SHA-256.
  100% configurable y portable mediante backup-config.json (cero hardcodeo de empresas o BDs).

.PARAMETER ConfigPath
  Ruta opcional al archivo JSON de configuración (por defecto: backup-config.json en la misma carpeta).

.PARAMETER GenerarAhora
  Si se indica, ejecuta primero el script de respaldo en el VPS para generar copias frescas antes de descargar.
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
    Write-Host "[Backup] Se creó $ConfigPath desde la plantilla." -ForegroundColor Yellow
  } else {
    throw "No se encontró el archivo de configuración: $ConfigPath"
  }
}

$cfg = Get-Content -LiteralPath $ConfigPath -Raw -Encoding UTF8 | ConvertFrom-Json
$vpsTarget = "$($cfg.vpsUser)@$($cfg.vpsHost)"
$localRoot = $cfg.localBackupDir
$maxBackups = if ($cfg.localMaxBackups -and [int]$cfg.localMaxBackups -gt 0) {
  [int]$cfg.localMaxBackups
} elseif ($cfg.localRetentionDays -and [int]$cfg.localRetentionDays -gt 0) {
  [int]$cfg.localRetentionDays
} else {
  7
}
$unmappedRootName = if ($null -ne $cfg.unmappedFolder -and [string]$cfg.unmappedFolder -ne "") { [string]$cfg.unmappedFolder } else { "OTRAS_BASES" }
$downloadUnmapped = if ($null -ne $cfg.downloadUnmappedDbs) { [bool]$cfg.downloadUnmappedDbs } else { $true }

# Mapa dinámico BD -> Carpeta local (leído desde backup-config.json)
$dbMap = @{}
if ($cfg.dbFolderMap) {
  $cfg.dbFolderMap.PSObject.Properties | ForEach-Object {
    $dbMap[$_.Name.ToUpperInvariant()] = [string]$_.Value
  }
}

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

$stagingDir = Join-Path $env:TEMP ("trazalac_bak_stage_" + [guid]::NewGuid().ToString("N"))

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

  New-Item -ItemType Directory -Path $stagingDir -Force | Out-Null

  Write-BackupLog "Descargando respaldos del día '$latestFolder' en área temporal para validar integridad..." "Cyan"
  & scp @sshArgs "${vpsTarget}:$($cfg.vpsBackupDir)/$latestFolder/*.bak.gz" "$stagingDir\"
  if ($LASTEXITCODE -ne 0) { throw "Falló la descarga de archivos .bak.gz por SCP (exit $LASTEXITCODE)." }

  & scp @sshArgs "${vpsTarget}:$($cfg.vpsBackupDir)/$latestFolder/SHA256SUMS.txt" "$stagingDir\" 2>$null
  $shaManifest = Join-Path $stagingDir "SHA256SUMS.txt"
  $hashByFile = @{}

  if (Test-Path -LiteralPath $shaManifest) {
    $shaLines = Get-Content -LiteralPath $shaManifest | Where-Object { $_ -and $_.Trim() -ne "" }
    $verificados = 0
    foreach ($entry in $shaLines) {
      if ($entry -match '^([0-9a-fA-F]{64})\s+\*?(.+)$') {
        $expectedHash = $Matches[1].ToLowerInvariant()
        $fileName = $Matches[2].Trim()
        $localFile = Join-Path $stagingDir $fileName
        if (-not (Test-Path -LiteralPath $localFile)) {
          throw "Archivo faltante según SHA256SUMS.txt: $fileName"
        }
        $actualHash = (Get-FileHash -LiteralPath $localFile -Algorithm SHA256).Hash.ToLowerInvariant()
        if ($actualHash -ne $expectedHash) {
          throw "ERROR DE INTEGRIDAD SHA-256 en $fileName (esperado $expectedHash, obtenido $actualHash)"
        }
        $hashByFile[$fileName] = $expectedHash
        $verificados++
      }
    }
    Write-BackupLog "Integridad SHA-256 verificada: $verificados/$($shaLines.Count) archivos OK." "Green"
  } else {
    Write-BackupLog "Aviso: el respaldo '$latestFolder' no incluye SHA256SUMS.txt." "Yellow"
  }

  # Distribuir cada .bak.gz validado en su carpeta correspondiente
  $stagedFiles = Get-ChildItem -LiteralPath $stagingDir -Filter "*.bak.gz"
  $resumen = @()
  $carpetasUsadas = New-Object System.Collections.Generic.HashSet[string]

  foreach ($f in $stagedFiles) {
    $dbName = $f.Name -replace "_\d{4}-\d{2}-\d{2}\.bak\.gz$", ""
    $dbKey = $dbName.ToUpperInvariant()

    if ($dbMap.ContainsKey($dbKey)) {
      $targetDir = Join-Path $localRoot $dbMap[$dbKey]
    } elseif ($downloadUnmapped) {
      $targetDir = Join-Path (Join-Path $localRoot $unmappedRootName) $dbName
    } else {
      Write-BackupLog "Omitiendo BD no mapeada (downloadUnmappedDbs=false): $dbName" "DarkGray"
      continue
    }

    if (-not (Test-Path -LiteralPath $targetDir)) {
      New-Item -ItemType Directory -Path $targetDir -Force | Out-Null
    }

    $destFile = Join-Path $targetDir $f.Name
    Move-Item -LiteralPath $f.FullName -Destination $destFile -Force

    if ($hashByFile.ContainsKey($f.Name)) {
      Set-Content -LiteralPath ($destFile + ".sha256") -Value "$($hashByFile[$f.Name])  $($f.Name)" -Encoding ASCII
    }

    [void]$carpetasUsadas.Add($targetDir)
    $resumen += [PSCustomObject]@{
      BaseDatos = $dbName
      Carpeta   = ($targetDir -replace [regex]::Escape($localRoot + "\"), "")
      Archivo   = $f.Name
      MB        = [math]::Round((Get-Item -LiteralPath $destFile).Length / 1MB, 2)
    }
  }

  $totalMb = [math]::Round((($resumen | Measure-Object -Property MB -Sum).Sum), 2)
  Write-BackupLog "Distribución completada: $($resumen.Count) bases de datos (${totalMb} MB) organizadas en '$localRoot'." "Green"
  $resumen | Format-Table -AutoSize

  # Limpieza local FIFO exacta: conservar solo los últimos $maxBackups (7) respaldos más recientes por carpeta
  foreach ($dir in $carpetasUsadas) {
    $baks = Get-ChildItem -LiteralPath $dir -File -Filter "*.bak.gz" | Sort-Object Name -Descending
    if ($baks.Count -gt $maxBackups) {
      $baks | Select-Object -Skip $maxBackups | ForEach-Object {
        Write-BackupLog "Eliminando respaldo local antiguo (FIFO > $maxBackups): $($_.FullName)" "DarkGray"
        Remove-Item -LiteralPath $_.FullName -Force
        $shaFile = $_.FullName + ".sha256"
        if (Test-Path -LiteralPath $shaFile) {
          Remove-Item -LiteralPath $shaFile -Force
        }
      }
    }
  }

  Write-BackupLog "OK -> $localRoot (día $latestFolder)" "Green"
} catch {
  Write-BackupLog "ERROR: $($_.Exception.Message)" "Red"
  throw
} finally {
  if (Test-Path -LiteralPath $stagingDir) {
    Remove-Item -LiteralPath $stagingDir -Recurse -Force -ErrorAction SilentlyContinue
  }
}
