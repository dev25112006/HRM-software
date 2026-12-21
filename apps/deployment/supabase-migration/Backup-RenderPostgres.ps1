[CmdletBinding()]
param(
  [Parameter(Mandatory)][string]$OutputDirectory,
  [Parameter(Mandatory)][switch]$ConfirmEncryptedStorage
)

. (Join-Path $PSScriptRoot 'Migration.Common.ps1')
Assert-PostgresTools
if (-not $ConfirmEncryptedStorage) { throw 'Backups contain production HR data. Choose an encrypted-at-rest location and rerun with -ConfirmEncryptedStorage.' }
$storageConfirmation = Read-Host 'Confirm that the chosen backup volume is encrypted at rest by typing ENCRYPTED STORAGE'
if ($storageConfirmation -cne 'ENCRYPTED STORAGE') { throw 'Encrypted-storage confirmation did not match; no backup was started.' }
$repoRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..\..'))
$outputPath = [IO.Path]::GetFullPath($OutputDirectory)
if ($outputPath.StartsWith($repoRoot, [StringComparison]::OrdinalIgnoreCase)) { throw 'Backup output must be outside the repository so production data cannot be committed accidentally.' }
New-Item -ItemType Directory -Path $outputPath -Force | Out-Null
$runId = Get-Date -Format 'yyyyMMdd-HHmmss'
$runDirectory = Join-Path $outputPath "people-pilot-render-$runId"
New-Item -ItemType Directory -Path $runDirectory | Out-Null
$logPath = Join-Path $runDirectory 'migration.log'
$dumpPath = Join-Path $runDirectory 'render-source.dump'
$endpoint = $null
try {
  $endpoint = Read-PostgresEndpoint -Label 'Render source'
  Write-MigrationLog $logPath 'Read-only source backup started.'
  $version = Invoke-PostgresTool -Tool 'psql' -Endpoint $endpoint -Arguments @('--no-psqlrc', '--set=ON_ERROR_STOP=1', '--tuples-only', '--no-align', '--command=SHOW server_version')
  $version | Set-Content -LiteralPath (Join-Path $runDirectory 'source-postgres-version.txt') -Encoding UTF8
  [pscustomobject]@{ Host = $endpoint.Host; Port = $endpoint.Port; Database = $endpoint.Database } |
    ConvertTo-Json | Set-Content -LiteralPath (Join-Path $runDirectory 'source-target.json') -Encoding UTF8
  $null = Invoke-PostgresTool -Tool 'pg_dump' -Endpoint $endpoint -Arguments @('--format=custom', "--file=$dumpPath", '--verbose')
  if (-not (Test-Path -LiteralPath $dumpPath) -or (Get-Item -LiteralPath $dumpPath).Length -lt 1024) { throw 'Backup archive was not created or is unexpectedly small.' }
  $toc = Invoke-PostgresTool -Tool 'pg_restore' -Endpoint $endpoint -Arguments @('--list', $dumpPath)
  if (-not ($toc | Where-Object { $_ -match 'TABLE DATA|TABLE ' })) { throw 'Backup archive verification found no table entries.' }
  $toc | Set-Content -LiteralPath (Join-Path $runDirectory 'archive-contents.txt') -Encoding UTF8
  # Read/decompress all archive entries without restoring or writing plaintext data.
  $null = Invoke-PostgresTool -Tool 'pg_restore' -Endpoint $endpoint -Arguments @('--exit-on-error', '--file=NUL', $dumpPath)
  Save-DatabaseInventory -Endpoint $endpoint -Directory (Join-Path $runDirectory 'source-inventory')
  Write-MigrationLog $logPath 'Archive integrity and source inventory completed; source database was not modified.'
  Write-Host "Backup and inventory saved under: $runDirectory"
  Write-Host 'The archive includes production data. Keep this directory on encrypted storage and restrict access.'
}
catch {
  if (Test-Path -LiteralPath $logPath) { Write-MigrationLog $logPath 'Backup stopped after a failure; review the sanitized error below.' }
  throw $_
}
finally {
  Clear-EndpointSecret $endpoint
}
