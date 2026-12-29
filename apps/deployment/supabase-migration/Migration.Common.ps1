Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Write-MigrationLog {
  param([Parameter(Mandatory)][string]$Path, [Parameter(Mandatory)][string]$Message)
  $line = "$(Get-Date -Format 'yyyy-MM-ddTHH:mm:ssK') $Message"
  Add-Content -LiteralPath $Path -Value $line -Encoding UTF8
  Write-Host $line
}

function Assert-PostgresTools {
  foreach ($tool in @('pg_dump', 'pg_restore', 'psql')) {
    if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) {
      throw "Required PostgreSQL client '$tool' was not found on PATH. Install PostgreSQL client tools (version 16 or newer) and retry."
    }
  }
}

function Read-PostgresEndpoint {
  param([Parameter(Mandatory)][string]$Label)
  $hostName = (Read-Host "$Label host (copy the host only; never paste a full connection string)").Trim()
  if (-not $hostName -or $hostName -match '[\s/@?#]') { throw 'Host must be a hostname only.' }
  $portText = (Read-Host "$Label port").Trim()
  $port = 0
  if (-not [int]::TryParse($portText, [ref]$port) -or $port -lt 1 -or $port -gt 65535) { throw 'Port must be an integer from 1 to 65535.' }
  $database = (Read-Host "$Label database name").Trim()
  $user = (Read-Host "$Label database user").Trim()
  if (-not $database -or $database -match '[\r\n\0]' -or -not $user -or $user -match '[\r\n\0]') { throw 'Database and user names are required.' }
  $password = Read-Host "$Label database password (input is hidden)" -AsSecureString
  if (-not $password -or $password.Length -eq 0) { throw 'A database password is required.' }
  return [pscustomobject]@{ Host = $hostName; Port = $port; Database = $database; User = $user; Password = $password }
}

function Invoke-PostgresTool {
  param(
    [Parameter(Mandatory)][string]$Tool,
    [Parameter(Mandatory)]$Endpoint,
    [Parameter(Mandatory)][string[]]$Arguments
  )
  $command = Get-Command $Tool -ErrorAction Stop
  $oldPassword = $env:PGPASSWORD
  $oldSslMode = $env:PGSSLMODE
  $bstr = [IntPtr]::Zero
  try {
    $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($Endpoint.Password)
    $env:PGPASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
    $env:PGSSLMODE = 'require'
    $connectionArgs = @("--host=$($Endpoint.Host)", "--port=$($Endpoint.Port)", "--username=$($Endpoint.User)", "--dbname=$($Endpoint.Database)", '--no-password')
    $output = @(& $command.Source @connectionArgs @Arguments 2>&1 | ForEach-Object { [string]$_ })
    $exitCode = $LASTEXITCODE
    if ($exitCode -ne 0) {
      # Never echo native diagnostics: they can contain server/user details.
      throw "$Tool failed with exit code $exitCode. Native output was suppressed to protect connection details."
    }
    return ,$output
  }
  finally {
    if ($bstr -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
    $env:PGPASSWORD = $oldPassword
    $env:PGSSLMODE = $oldSslMode
  }
}

function Save-DatabaseInventory {
  param([Parameter(Mandatory)]$Endpoint, [Parameter(Mandatory)][string]$Directory)
  New-Item -ItemType Directory -Path $Directory -Force | Out-Null
  $queries = [ordered]@{
    schemas = "SELECT nspname AS schema_name, pg_get_userbyid(nspowner) AS owner FROM pg_namespace WHERE nspname !~ '^pg_' AND nspname <> 'information_schema' ORDER BY 1"
    roles = "SELECT rolname, rolsuper, rolinherit, rolcreaterole, rolcreatedb, rolcanlogin, rolreplication, rolbypassrls FROM pg_roles WHERE rolname !~ '^pg_' ORDER BY 1"
    memberships = "SELECT parent.rolname AS granted_role, member.rolname AS member_role, grantor.rolname AS grantor, m.admin_option FROM pg_auth_members m JOIN pg_roles parent ON parent.oid=m.roleid JOIN pg_roles member ON member.oid=m.member JOIN pg_roles grantor ON grantor.oid=m.grantor ORDER BY 1,2"
    table_grants = "SELECT table_schema, table_name, grantee, privilege_type, is_grantable FROM information_schema.role_table_grants WHERE table_schema !~ '^pg_' AND table_schema <> 'information_schema' ORDER BY 1,2,3,4"
    schema_grants = "SELECT r.rolname AS role_name, n.nspname AS schema_name, has_schema_privilege(r.oid,n.oid,'USAGE') AS can_use, has_schema_privilege(r.oid,n.oid,'CREATE') AS can_create FROM pg_roles r CROSS JOIN pg_namespace n WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema' AND r.rolname !~ '^pg_' ORDER BY 1,2"
    tables = "SELECT n.nspname AS schema_name, c.relname AS relation_name, c.relkind, pg_get_userbyid(c.relowner) AS owner, c.relrowsecurity AS rls_enabled, c.relforcerowsecurity AS rls_forced FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema' AND c.relkind IN ('r','p','v','m','f') ORDER BY 1,2"
    sequences = "SELECT schemaname AS sequence_schema, sequencename AS sequence_name, last_value, start_value, min_value, max_value, increment_by, cycle FROM pg_sequences ORDER BY 1,2"
    indexes = "SELECT p.schemaname AS schema_name, p.tablename AS table_name, p.indexname AS index_name, p.indexdef, i.indisvalid AS is_valid, i.indisready AS is_ready FROM pg_indexes p JOIN pg_class x ON x.relname=p.indexname JOIN pg_namespace n ON n.oid=x.relnamespace AND n.nspname=p.schemaname JOIN pg_index i ON i.indexrelid=x.oid WHERE p.schemaname !~ '^pg_' AND p.schemaname <> 'information_schema' ORDER BY 1,2,3"
    constraints = "SELECT n.nspname AS schema_name, c.relname AS table_name, con.conname AS constraint_name, con.contype AS constraint_type, con.convalidated AS validated, pg_get_constraintdef(con.oid, true) AS definition FROM pg_constraint con JOIN pg_class c ON c.oid=con.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname !~ '^pg_' AND n.nspname <> 'information_schema' ORDER BY 1,2,3"
    policies = "SELECT schemaname AS schema_name, tablename AS table_name, policyname, permissive, roles, cmd, qual AS using_expression, with_check FROM pg_policies WHERE schemaname !~ '^pg_' AND schemaname <> 'information_schema' ORDER BY 1,2,3"
    extensions = "SELECT e.extname AS extension_name, e.extversion AS version, n.nspname AS schema_name FROM pg_extension e JOIN pg_namespace n ON n.oid=e.extnamespace ORDER BY 1"
  }
  foreach ($name in $queries.Keys) {
    $lines = Invoke-PostgresTool -Tool 'psql' -Endpoint $Endpoint -Arguments @('--no-psqlrc', '--set=ON_ERROR_STOP=1', '--csv', "--command=$($queries[$name])")
    $lines | Set-Content -LiteralPath (Join-Path $Directory "$name.csv") -Encoding UTF8
  }

  $hasPrismaHistory = Invoke-PostgresTool -Tool 'psql' -Endpoint $Endpoint -Arguments @('--no-psqlrc', '--set=ON_ERROR_STOP=1', '--tuples-only', '--no-align', "--command=SELECT to_regclass('public._prisma_migrations') IS NOT NULL")
  if (($hasPrismaHistory -join '').Trim() -eq 't') {
    $history = Invoke-PostgresTool -Tool 'psql' -Endpoint $Endpoint -Arguments @('--no-psqlrc', '--set=ON_ERROR_STOP=1', '--csv', '--command=SELECT migration_name, checksum, started_at, finished_at, rolled_back_at, applied_steps_count FROM public._prisma_migrations ORDER BY started_at')
    $history | Set-Content -LiteralPath (Join-Path $Directory 'prisma-migrations.csv') -Encoding UTF8
  }

  # Exact public table counts allow a source/target comparison. This is read-only,
  # but scans each table; run during a planned maintenance window on large DBs.
  $tables = Invoke-PostgresTool -Tool 'psql' -Endpoint $Endpoint -Arguments @('--no-psqlrc', '--set=ON_ERROR_STOP=1', '--tuples-only', '--no-align', '--field-separator=|', "--command=SELECT schemaname, tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY 1,2")
  $countQueries = @()
  foreach ($line in $tables) {
    $parts = $line -split '\|', 2
    if ($parts.Count -ne 2) { continue }
    $schemaName = $parts[0].Trim(); $tableName = $parts[1].Trim()
    $quotedSchema = '"' + $schemaName.Replace('"', '""') + '"'
    $quotedTable = '"' + $tableName.Replace('"', '""') + '"'
    $label = ($schemaName + '.' + $tableName).Replace("'", "''")
    $countQueries += "SELECT '$label' AS relation, count(*)::bigint AS row_count FROM $quotedSchema.$quotedTable"
  }
  if ($countQueries.Count -gt 0) {
    $counts = Invoke-PostgresTool -Tool 'psql' -Endpoint $Endpoint -Arguments @('--no-psqlrc', '--set=ON_ERROR_STOP=1', '--csv', "--command=$($countQueries -join ' UNION ALL ')")
    $counts | Set-Content -LiteralPath (Join-Path $Directory 'public-row-counts.csv') -Encoding UTF8
  }
  else {
    'relation,row_count' | Set-Content -LiteralPath (Join-Path $Directory 'public-row-counts.csv') -Encoding UTF8
  }
}

function Clear-EndpointSecret {
  param($Endpoint)
  if ($Endpoint -and $Endpoint.Password) { $Endpoint.Password.Dispose(); $Endpoint.Password = $null }
}
