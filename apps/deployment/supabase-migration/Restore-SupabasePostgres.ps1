[CmdletBinding()]
param(
  [Parameter(Mandatory)][string]$BackupDirectory,
  [Parameter(Mandatory)][switch]$ApproveImport
)

. (Join-Path $PSScriptRoot 'Migration.Common.ps1')
Assert-PostgresTools
if (-not $ApproveImport) { throw 'Import is disabled until the migration plan is explicitly approved. Re-run with -ApproveImport only for a new, empty Supabase project after reviewing the source inventory.' }
$backupPath = [IO.Path]::GetFullPath($BackupDirectory)
$dumpPath = Join-Path $backupPath 'render-source.dump'
$sourceCountsPath = Join-Path $backupPath 'source-inventory\public-row-counts.csv'
if (-not (Test-Path -LiteralPath $dumpPath) -or -not (Test-Path -LiteralPath $sourceCountsPath) -or -not (Test-Path -LiteralPath (Join-Path $backupPath 'source-target.json'))) { throw 'The verified archive, source endpoint manifest, or row-count inventory is missing.' }
$toc = & (Get-Command 'pg_restore' -ErrorAction Stop).Source '--list' $dumpPath 2>&1
if ($LASTEXITCODE -ne 0 -or -not ($toc | Where-Object { [string]$_ -match 'TABLE DATA|TABLE ' })) { throw 'The backup archive failed its pre-import integrity check.' }
$endpoint = $null
$runId = Get-Date -Format 'yyyyMMdd-HHmmss'
$logPath = Join-Path $backupPath "supabase-restore-$runId.log"
try {
  $endpoint = Read-PostgresEndpoint -Label 'Supabase destination (Session pooler, port 5432)'
  if ($endpoint.Port -ne 5432 -or $endpoint.Host -notmatch '\.pooler\.supabase\.com$') { throw 'Destination must be the Supabase shared Session pooler endpoint copied from Dashboard Connect, using port 5432.' }
  $source = Get-Content -LiteralPath (Join-Path $backupPath 'source-target.json') -Raw | ConvertFrom-Json
  if ($endpoint.Host -ieq $source.Host -and $endpoint.Port -eq [int]$source.Port -and $endpoint.Database -ceq $source.Database) { throw 'Destination matches the Render source endpoint. Import refused.' }
  $sourcePolicies = @(Import-Csv -LiteralPath (Join-Path $backupPath 'source-inventory\policies.csv'))
  $sourceTables = @(Import-Csv -LiteralPath (Join-Path $backupPath 'source-inventory\tables.csv'))
  if ($sourcePolicies.Count -gt 0 -or (@($sourceTables | Where-Object { $_.rls_enabled -eq 't' -or $_.rls_forced -eq 't' })).Count -gt 0) {
    throw 'Source inventory contains RLS policies or enabled RLS. Review and explicitly map roles/policies before import; no import was started.'
  }
  $sourceVersionText = Get-Content -LiteralPath (Join-Path $backupPath 'source-postgres-version.txt') -Raw
  $sourceMajorMatch = [regex]::Match($sourceVersionText, '(?m)^\s*(?:PostgreSQL\s+)?(\d+)')
  if (-not $sourceMajorMatch.Success) { throw 'Could not determine source PostgreSQL major version from the backup inventory.' }
  $targetVersionText = Invoke-PostgresTool -Tool 'psql' -Endpoint $endpoint -Arguments @('--no-psqlrc', '--set=ON_ERROR_STOP=1', '--tuples-only', '--no-align', '--command=SHOW server_version')
  $targetMajorMatch = [regex]::Match(($targetVersionText -join ''), '^(\d+)')
  if (-not $targetMajorMatch.Success -or [int]$targetMajorMatch.Groups[1].Value -lt [int]$sourceMajorMatch.Groups[1].Value) { throw 'Supabase PostgreSQL major version is older than the Render source; import refused.' }
  $extensionAvailable = Invoke-PostgresTool -Tool 'psql' -Endpoint $endpoint -Arguments @('--no-psqlrc', '--set=ON_ERROR_STOP=1', '--tuples-only', '--no-align', "--command=SELECT EXISTS (SELECT 1 FROM pg_available_extensions WHERE name='pg_trgm')")
  if (($extensionAvailable -join '').Trim() -ne 't') { throw 'Supabase does not report pg_trgm as an available extension; import refused.' }
  $confirmation = Read-Host "Type exactly RESTORE TO NEW SUPABASE DATABASE $($endpoint.Database) to continue"
  if ($confirmation -cne "RESTORE TO NEW SUPABASE DATABASE $($endpoint.Database)") { throw 'Destination confirmation did not match; no import was started.' }
  Write-MigrationLog $logPath 'Destination preflight started.'
  $existing = Invoke-PostgresTool -Tool 'psql' -Endpoint $endpoint -Arguments @('--no-psqlrc', '--set=ON_ERROR_STOP=1', '--tuples-only', '--no-align', "--command=SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p','S','v','m','f')")
  if (($existing -join '').Trim() -ne '0') { throw 'Destination public schema is not empty. Import refused; no objects were dropped or overwritten.' }
  Write-MigrationLog $logPath 'Import started into an empty public schema; no clean/drop/create-database options are used.'
  $null = Invoke-PostgresTool -Tool 'pg_restore' -Endpoint $endpoint -Arguments @('--exit-on-error', '--single-transaction', '--no-owner', '--no-acl', $dumpPath)
  Save-DatabaseInventory -Endpoint $endpoint -Directory (Join-Path $backupPath "supabase-inventory-$runId")
  $sourceCounts = Import-Csv -LiteralPath $sourceCountsPath
  $targetCounts = Import-Csv -LiteralPath (Join-Path $backupPath "supabase-inventory-$runId\public-row-counts.csv")
  $sourceMap = @{}; foreach ($row in $sourceCounts) { if ($row.relation) { $sourceMap[$row.relation] = [long]$row.row_count } }
  $targetMap = @{}; foreach ($row in $targetCounts) { if ($row.relation) { $targetMap[$row.relation] = [long]$row.row_count } }
  $differences = @()
  foreach ($relation in @($sourceMap.Keys + $targetMap.Keys | Sort-Object -Unique)) {
    if (-not $sourceMap.ContainsKey($relation) -or -not $targetMap.ContainsKey($relation) -or $sourceMap[$relation] -ne $targetMap[$relation]) {
      $differences += $relation
    }
  }
  if ($differences.Count -gt 0) { throw "Restore completed, but exact public row counts differ for $($differences.Count) relation(s). Do not switch Render; compare the saved source and destination inventory reports." }
  Write-MigrationLog $logPath 'Restore completed and exact public table row counts match the source. No Render setting was changed.'
  Write-Host 'Restore and row-count comparison completed. Continue with schema, extension, RLS, role, Prisma migration-history, and application verification before any connection switch.'
}
catch {
  if (Test-Path -LiteralPath $logPath) { Write-MigrationLog $logPath 'Restore workflow stopped; inspect the inventory and sanitized error. The Render source was not modified.' }
  throw $_
}
finally {
  Clear-EndpointSecret $endpoint
}
