[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$repoRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..\..'))
$secureUrl = Read-Host 'Paste the DATABASE_URL for the database to inspect (input is hidden; do not use a shell command-line argument)' -AsSecureString
$bstr = [IntPtr]::Zero
$previousUrl = $env:DATABASE_URL
try {
  $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureUrl)
  $env:DATABASE_URL = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
  $parsed = [Uri]$env:DATABASE_URL
  if ($parsed.Scheme -notin @('postgres', 'postgresql') -or -not $parsed.Host -or -not $parsed.AbsolutePath.Trim('/')) {
    throw 'DATABASE_URL must be a valid PostgreSQL URI with a host and database name.'
  }
  Push-Location $repoRoot
  try {
    & node (Join-Path $repoRoot 'apps\deployment\inspect-migration-target.cjs')
    if ($LASTEXITCODE -ne 0) { throw "Read-only target inspection failed with exit code $LASTEXITCODE. No migration was applied." }
  }
  finally { Pop-Location }
}
finally {
  if ($bstr -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
  $secureUrl.Dispose()
  $env:DATABASE_URL = $previousUrl
}
