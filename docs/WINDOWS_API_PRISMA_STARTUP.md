# Windows API startup and Prisma Client

## Use the repository Node version

The repository pins Node `24.22.1` in `.node-version` and requires `>=24.22.1 <25` in the root `package.json`. This workspace was running Node `24.22.0`, which explains pnpm's engine warning. The warning is separate from a Windows DLL rename failure, but use the pinned version for supported development:

```powershell
nvm install 24.22.1
nvm use 24.22.1
node --version
pnpm --version
```

The expected versions are Node `v24.22.1` and pnpm `10.5.2` (or another version accepted by the root engine range).

## Start the API

From the repository root:

```powershell
pnpm --filter @hrm/api dev
```

The watcher checks whether the generated Prisma Client matches the current schema and Prisma package before generation. It compiles TypeScript first, then starts the API child process. `pnpm --filter @hrm/api build` and development startup share a cross-process generation lock. A waiting process rechecks the client after acquiring the lock, so it skips a generation another process already completed.

If the schema changed while an API process from this workspace is still running, its loaded DLL cannot be replaced on Windows. Stop that API process normally before regenerating. Do not stop unrelated Node applications. To identify Node processes that have this workspace's Prisma engine loaded:

```powershell
Get-Process -Name node -ErrorAction SilentlyContinue | ForEach-Object {
  $nodeProcess = $_
  $nodeProcess.Modules |
    Where-Object { $_.ModuleName -eq 'query_engine-windows.dll.node' } |
    Select-Object @{Name='ProcessId';Expression={$nodeProcess.Id}}, FileName
}
Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue |
  Where-Object { $_.LocalPort -in 4000, 4001 } |
  Select-Object LocalAddress, LocalPort, OwningProcess
```

Inspect the command line before stopping a listed PID. Only stop a process confirmed to be a stale People Pilot API, then regenerate and restart:

```powershell
Get-CimInstance Win32_Process -Filter "ProcessId = <PID>" | Select-Object ProcessId, CommandLine
Stop-Process -Id <PID>
pnpm --filter @hrm/api prisma:generate
pnpm --filter @hrm/api dev
```

The Prisma wrapper also retries the specific Windows `EPERM` query-engine rename twice with short delays. If it still fails, it reports matching People Pilot API/Prisma processes where Windows permits that inspection; it does not kill processes, remove engine files, or start the API with an outdated client.

No manual file cleanup is normally needed. The generator lock has an owner PID and token; abandoned locks from exited processes can be recovered safely. An unreadable or malformed lock is preserved and reported rather than deleted.

## Check API and database readiness

After the API starts:

```powershell
Invoke-RestMethod http://127.0.0.1:4000/health
Invoke-RestMethod http://127.0.0.1:4000/health/readiness
```

Readiness should report `ready: true` and `databaseConnected: true`.
