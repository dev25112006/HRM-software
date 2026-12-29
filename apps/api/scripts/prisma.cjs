const path = require('node:path');
const fs = require('node:fs');
const { createHash } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const dotenv = require('dotenv');
const { hasQueryEngine } = require('./prisma-platform.cjs');
const { createPrismaGenerationLock } = require('./prisma-generation-lock.cjs');
const { runWithWindowsEngineRetry } = require('./prisma-generation-retry.cjs');

const apiRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(apiRoot, '..', '..');

dotenv.config({ path: path.join(repoRoot, '.env') });

const command = process.argv[2];
const isGenerateCommand = command === 'generate' || command === 'generate-if-needed';
const clientEntry = require.resolve('@prisma/client', { paths: [apiRoot] });
const generatedClientDir = path.resolve(path.dirname(clientEntry), '..', '..', '.prisma', 'client');
const sourceSchemaPath = path.join(apiRoot, 'prisma', 'schema.prisma');
const lockPath = path.join(apiRoot, '.prisma-generate.lock');
const WINDOWS_ENGINE_RENAME_RETRY_DELAYS_MS = [500, 1500];

async function generatedClientIsCurrent() {
  try {
    const prismaPackagePath = require.resolve('prisma/package.json', { paths: [apiRoot] });
    const platformModulePath = require.resolve('@prisma/get-platform', { paths: [path.dirname(prismaPackagePath)] });
    const { getBinaryTargetForCurrentPlatform } = require(platformModulePath);
    const binaryTarget = await getBinaryTargetForCurrentPlatform();
    const sourceSchema = fs.statSync(sourceSchemaPath);
    const generatedSchemaPath = path.join(generatedClientDir, 'schema.prisma');
    const generatedIndexPath = path.join(generatedClientDir, 'index.js');
    const generatedPackagePath = path.join(generatedClientDir, 'package.json');
    const generatedSchema = fs.statSync(generatedSchemaPath);
    const generatedIndex = fs.readFileSync(generatedIndexPath, 'utf8');
    const generatedPackage = JSON.parse(fs.readFileSync(generatedPackagePath, 'utf8'));
    const clientVersion = require('@prisma/client/package.json').version;
    const prismaVersion = require('prisma/package.json').version;
    const generatedSchemaHash = createHash('sha256').update(fs.readFileSync(generatedSchemaPath)).digest('hex');
    const packageHash = typeof generatedPackage.name === 'string'
      ? generatedPackage.name.match(/^prisma-client-([a-f\d]{64})$/i)?.[1]
      : undefined;

    return sourceSchema.mtimeMs <= generatedSchema.mtimeMs
      && clientVersion === prismaVersion
      && generatedIndex.includes(`client: "${clientVersion}"`)
      && packageHash?.toLowerCase() === generatedSchemaHash
      && hasQueryEngine(generatedClientDir, binaryTarget);
  } catch {
    return false;
  }
}

function windowsApiProcessDiagnostics() {
  if (process.platform !== 'win32') return '';
  const escapedEnginePath = path.join(generatedClientDir, 'query_engine-windows.dll.node').replace(/'/g, "''");
  const script = [
    "$ErrorActionPreference = 'Stop'",
    `$engine = [IO.Path]::GetFullPath('${escapedEnginePath}')`,
    "Get-Process -Name node -ErrorAction SilentlyContinue | ForEach-Object {",
    '  $p = $_',
    '  try {',
    '    $loaded = $p.Modules | Where-Object { [IO.Path]::GetFullPath($_.FileName) -ieq $engine } | Select-Object -First 1',
    '    if ($loaded) {',
    "      $process = Get-CimInstance Win32_Process -Filter \"ProcessId = $($p.Id)\" -ErrorAction SilentlyContinue",
    `      $kind = if ($process.CommandLine -match '(?i)start-enterprise-demo-2-api|dev-watch\\.cjs|dist(-dev)?[\\/]+main\\.js') { 'People Pilot development API or watcher' } else { 'Node process loading this workspace engine' }`,
    '      "PID $($p.Id): $kind"',
    '    }',
    '  } catch { "PID $($p.Id): engine is loaded; command details could not be read" }',
    '}',
  ].join('\n');
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    encoding: 'utf8',
    timeout: 5_000,
    windowsHide: true,
  });
  if (result.error || result.status !== 0) return 'Windows could not enumerate matching API processes automatically. Inspect Node command lines with Get-CimInstance Win32_Process before stopping any process.';
  return result.stdout.trim() || 'No Node process matching this workspace API command was detected.';
}

function windowsEngineProcessHolders() {
  if (process.platform !== 'win32') return [];
  const escapedEnginePath = path.join(generatedClientDir, 'query_engine-windows.dll.node').replace(/'/g, "''");
  const script = [
    "$ErrorActionPreference = 'Stop'",
    `$engine = [IO.Path]::GetFullPath('${escapedEnginePath}')`,
    "Get-Process -Name node -ErrorAction SilentlyContinue | ForEach-Object {",
    '  $p = $_',
    '  try {',
    '    $loaded = $p.Modules | Where-Object { [IO.Path]::GetFullPath($_.FileName) -ieq $engine } | Select-Object -First 1',
    '    if ($loaded) { "PID $($p.Id)" }',
    '  } catch { }',
    '}',
  ].join('\n');
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    encoding: 'utf8',
    timeout: 5_000,
    windowsHide: true,
  });
  if (result.error || result.status !== 0) return null;
  return result.stdout.split(/\r?\n/).map((line) => line.trim()).filter((line) => /^PID \d+$/.test(line));
}

function runPrismaGenerate(cliPath, cliArgs) {
  return spawnSync(process.execPath, [cliPath, ...cliArgs], {
    cwd: apiRoot,
    env: process.env,
    encoding: 'utf8',
    maxBuffer: 10 * 1024 * 1024,
    windowsHide: true,
  });
}

async function generateWithWindowsLockRetry(cliPath, cliArgs) {
  return runWithWindowsEngineRetry({
    isWindows: process.platform === 'win32',
    delaysMs: WINDOWS_ENGINE_RENAME_RETRY_DELAYS_MS,
    run: () => runPrismaGenerate(cliPath, cliArgs),
    wait: (delay) => new Promise((resolve) => setTimeout(resolve, delay)),
    onAttempt: (result) => {
      if (result.stdout) process.stdout.write(result.stdout);
      if (result.stderr) process.stderr.write(result.stderr);
      if (result.error) process.stderr.write(`Could not start Prisma CLI: ${result.error.message}\n`);
    },
    onRetry: (attempt, maxAttempts, delay) => {
      process.stderr.write(`Prisma could not replace the Windows query-engine DLL (attempt ${attempt}/${maxAttempts}); retrying after ${delay}ms.\n`);
    },
    onExhausted: (maxAttempts) => {
      process.stderr.write(`Prisma could not replace query_engine-windows.dll.node after ${maxAttempts} attempts. Stop only a confirmed process using this workspace's engine, then rerun. No active engine was deleted.\n${windowsApiProcessDiagnostics()}\n`);
    },
  }).then((status) => status);
}

async function main() {
  if (command === 'generate-if-needed' && await generatedClientIsCurrent()) {
    process.stdout.write('Prisma Client is current; skipping generation.\n');
    return 0;
  }

  if (!isGenerateCommand) {
    const cliPath = require.resolve('prisma/build/index.js');
    const result = spawnSync(process.execPath, [cliPath, ...process.argv.slice(2)], {
      cwd: apiRoot,
      env: process.env,
      stdio: 'inherit',
    });
    if (result.error) process.stderr.write(`Could not start Prisma CLI: ${result.error.message}\n`);
    return result.status ?? 1;
  }

  const generationLock = createPrismaGenerationLock({ lockPath });
  await generationLock.acquire();
  try {
    // Another process may have generated the client while this process waited.
    if (command === 'generate-if-needed' && await generatedClientIsCurrent()) {
      process.stdout.write('Prisma Client was generated by another process; skipping duplicate generation.\n');
      return 0;
    }
    const engineHolders = windowsEngineProcessHolders();
    if (engineHolders?.length) {
      process.stderr.write(`Prisma Client needs regeneration, but an existing Node process has the current query-engine DLL loaded. It was left untouched. Stop only the confirmed People Pilot process, then rerun.\n${engineHolders.join('\n')}\n`);
      return 1;
    }
    const cliPath = require.resolve('prisma/build/index.js');
    const cliArgs = command === 'generate-if-needed' ? ['generate'] : process.argv.slice(2);
    return await generateWithWindowsLockRetry(cliPath, cliArgs);
  } finally {
    generationLock.release();
  }
}

main()
  .then((status) => { process.exitCode = status; })
  .catch((error) => {
    process.stderr.write(`Prisma CLI wrapper failed: ${error instanceof Error ? error.message : 'unknown error'}\n`);
    process.exitCode = 1;
  });
