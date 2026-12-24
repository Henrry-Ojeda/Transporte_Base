<#
.SYNOPSIS
  Motor automático de migraciones SQL versionadas (__SchemaVersions) para todas las BDs activas de TrazaLac (PROD_TRANSPORTE).
.DESCRIPTION
  Descubre dinámicamente todas las empresas activas con ProductoCodigo = 'PROD_TRANSPORTE' en DB_SAAS_MASTER,
  verifica dbo.__SchemaVersions en cada BD hija y ejecuta en orden numérico SOLO los scripts >= 39 aún no aplicados.
#>
param(
    [string]$SshHost = "root@84.247.178.194",
    [string]$SqlContainer = "sql_instancia",
    [string]$ScriptsDir = "$PSScriptRoot",
    [int]$MinMigrationNumber = 39,
    [switch]$DryRun
)

$ErrorActionPreference = "Stop"

$sqlPassword = $env:TRAZALAC_SQL_SA_PASSWORD
if ([string]::IsNullOrWhiteSpace($sqlPassword)) {
    Write-Error "Define la variable de entorno TRAZALAC_SQL_SA_PASSWORD antes de ejecutar Run-Migrations.ps1 (Cero secretos hardcodeados)."
    exit 1
}

function Invoke-RemoteSql {
    param([string]$Database, [string]$Query)
    $Query | ssh $SshHost "sed '1s/^\xef\xbb\xbf//' | docker exec -i $SqlContainer /opt/mssql-tools18/bin/sqlcmd -I -b -S localhost -U sa -P '$sqlPassword' -C -d '$Database' -h -1 -W"
    if ($LASTEXITCODE -ne 0) {
        throw "Error ejecutando SQL en $Database"
    }
}

$scripts = Get-ChildItem -Path $ScriptsDir -Filter "*.sql" |
    Where-Object { $_.Name -match '^(\d+)_.*\.sql$' -and [int]$Matches[1] -ge $MinMigrationNumber } |
    Sort-Object { [int]([regex]::Match($_.Name, '^(\d+)_').Groups[1].Value) }, Name

if ($scripts.Count -eq 0) {
    Write-Host "No hay scripts >= $MinMigrationNumber en $ScriptsDir." -ForegroundColor Yellow
    exit 0
}

Write-Host "Descubriendo BDs activas de PROD_TRANSPORTE en DB_SAAS_MASTER..." -ForegroundColor Cyan
$dbsRaw = Invoke-RemoteSql -Database "DB_SAAS_MASTER" -Query @"
SET NOCOUNT ON;
SELECT DISTINCT NombreBaseDatos
FROM TB_EMPRESAS
WHERE UPPER(LTRIM(RTRIM(ISNULL(Estado,'')))) = 'ACTIVA'
  AND UPPER(LTRIM(RTRIM(ISNULL(ProductoCodigo,'PROD_TRANSPORTE')))) = 'PROD_TRANSPORTE'
  AND NombreBaseDatos IS NOT NULL;
"@
$databases = $dbsRaw | ForEach-Object { $_.Trim() } | Where-Object { $_ -and $_ -notmatch '^-' }

if ($databases.Count -eq 0) {
    Write-Error "No se encontraron bases de datos activas de PROD_TRANSPORTE en DB_SAAS_MASTER."
    exit 1
}

Write-Host "BDs encontradas ($($databases.Count)): $($databases -join ', ')" -ForegroundColor Green

foreach ($db in $databases) {
    Write-Host "`n=== Evaluando BD: $db ===" -ForegroundColor Cyan
    $appliedRaw = Invoke-RemoteSql -Database $db -Query @"
SET NOCOUNT ON;
IF OBJECT_ID('dbo.__SchemaVersions','U') IS NOT NULL
    SELECT Version FROM dbo.__SchemaVersions;
"@
    $applied = [System.Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
    foreach ($line in $appliedRaw) {
        $v = $line.Trim()
        if ($v) { [void]$applied.Add($v) }
    }

    foreach ($script in $scripts) {
        $version = [System.IO.Path]::GetFileNameWithoutExtension($script.Name)
        if ($applied.Contains($version)) {
            Write-Host "  [SKIP] $version ya aplicada." -ForegroundColor DarkGray
            continue
        }

        $hash = (Get-FileHash -Path $script.FullName -Algorithm SHA256).Hash
        if ($DryRun) {
            Write-Host "  [DRY-RUN] Aplicaría $version ($($script.Name), SHA256=$($hash.Substring(0,12))...)" -ForegroundColor Yellow
            continue
        }

        Write-Host "  [APPLY] Ejecutando $($script.Name) en $db..." -ForegroundColor Yellow
        $remoteTmp = "/tmp/mig_$($script.Name)"
        scp $script.FullName "${SshHost}:${remoteTmp}" | Out-Null
        ssh $SshHost "sed -i '1s/^\xef\xbb\xbf//' '$remoteTmp' && docker exec -i $SqlContainer /opt/mssql-tools18/bin/sqlcmd -I -b -S localhost -U sa -P '$sqlPassword' -C -d '$db' < '$remoteTmp' && rm -f '$remoteTmp'"
        if ($LASTEXITCODE -ne 0) {
            Write-Error "FALLO aplicando $version en $db. Proceso detenido."
            exit 1
        }
        Invoke-RemoteSql -Database $db -Query @"
SET NOCOUNT ON;
IF NOT EXISTS (SELECT 1 FROM dbo.__SchemaVersions WHERE Version = '$version')
    INSERT INTO dbo.__SchemaVersions (Version, FileName, Checksum, AppliedBy) VALUES ('$version', '$($script.Name)', '$hash', 'Run-Migrations.ps1');
ELSE
    UPDATE dbo.__SchemaVersions SET Checksum = '$hash' WHERE Version = '$version' AND Checksum IS NULL;
"@ | Out-Null
        Write-Host "  [OK] $version aplicada y registrada en __SchemaVersions (SHA256=$($hash.Substring(0,12)))." -ForegroundColor Green
    }
}

Write-Host "`nMigraciones multi-tenant completadas exitosamente." -ForegroundColor Green
