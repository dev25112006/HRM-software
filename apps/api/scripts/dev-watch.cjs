const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const ts = require('typescript');
const { createWatchLock } = require('./watch-lock.cjs');

const apiRoot = path.resolve(__dirname, '..');
const configPath = path.join(apiRoot, 'tsconfig.dev.json');
const outputDir = path.resolve(apiRoot, 'dist-dev');
const expectedOutputDir = path.resolve(apiRoot, 'dist-dev');

if (outputDir !== expectedOutputDir || path.dirname(outputDir) !== apiRoot || path.basename(outputDir) !== 'dist-dev') {
  throw new Error('Refusing to clean an unexpected API development output directory');
}

const config = ts.readConfigFile(configPath, ts.sys.readFile);
if (config.error) throw new Error(ts.flattenDiagnosticMessageText(config.error.messageText, '\n'));

const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, apiRoot, undefined, configPath);
if (parsed.errors.length) {
  throw new Error(ts.formatDiagnosticsWithColorAndContext(parsed.errors, {
    getCanonicalFileName: (fileName) => fileName,
    getCurrentDirectory: ts.sys.getCurrentDirectory,
    getNewLine: () => ts.sys.newLine,
  }));
}
if (path.resolve(parsed.options.outDir ?? '') !== expectedOutputDir) {
  throw new Error('The API watch compiler output must be apps/api/dist-dev');
}

const watchLock = createWatchLock({
  lockPath: path.join(apiRoot, '.dist-dev.watch.lock'),
  apiRoot,
  scriptPath: __filename,
});
watchLock.acquire();
process.once('exit', watchLock.release);

// Reuse a verified client when the schema and installed Prisma versions are
// unchanged. This avoids replacing the native DLL on every watcher restart.
const prismaGenerate = spawnSync(process.execPath, [path.join(__dirname, 'prisma.cjs'), 'generate-if-needed'], {
  cwd: apiRoot,
  env: process.env,
  stdio: 'inherit',
});
if (prismaGenerate.error) throw new Error(`Could not start Prisma Client generation: ${prismaGenerate.error.message}`);
if (prismaGenerate.status !== 0) throw new Error(`Prisma Client generation failed with exit code ${prismaGenerate.status ?? 'unknown'}`);

if (fs.existsSync(outputDir) && fs.lstatSync(outputDir).isSymbolicLink()) {
  throw new Error('Refusing to clean a linked API development output directory');
}
fs.rmSync(outputDir, { recursive: true, force: true });

const formatHost = {
  getCanonicalFileName: (fileName) => fileName,
  getCurrentDirectory: ts.sys.getCurrentDirectory,
  getNewLine: () => ts.sys.newLine,
};
const reportDiagnostic = (diagnostic) => {
  process.stderr.write(ts.formatDiagnosticsWithColorAndContext([diagnostic], formatHost));
};
const reportWatchStatus = (diagnostic) => {
  process.stdout.write(ts.formatDiagnostic(diagnostic, formatHost) + ts.sys.newLine);
};

let runningApp;
let shuttingDown = false;
let restartVersion = 0;
let restartChain = Promise.resolve();
let retryTimer;
let restartAttempts = 0;
const maxRestartDelayMs = 30_000;
const intentionalStops = new WeakSet();

function stopApp(child) {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    const timeout = setTimeout(() => {
      if (child.exitCode === null && child.signalCode === null) child.kill();
    }, 5000);
    timeout.unref();
    child.once('close', () => {
      clearTimeout(timeout);
      resolve();
    });
    child.kill('SIGTERM');
  });
}

async function restartApp() {
  if (retryTimer) {
    clearTimeout(retryTimer);
    retryTimer = undefined;
  }
  const version = ++restartVersion;
  restartChain = restartChain.then(async () => {
    const previous = runningApp;
    runningApp = undefined;
    if (previous) {
      intentionalStops.add(previous);
      await stopApp(previous);
    }
    if (shuttingDown || version !== restartVersion) return;

    const entryPoint = path.join(outputDir, 'main.js');
    const appModule = path.join(outputDir, 'app.module.js');
    if (!fs.existsSync(entryPoint) || !fs.existsSync(appModule)) {
      process.stderr.write('API watch build completed without main.js and app.module.js; application was not started.\n');
      return;
    }

    process.stdout.write(`Starting API from ${entryPoint}\n`);
    const child = spawn(process.execPath, [entryPoint], {
      cwd: apiRoot,
      env: process.env,
      stdio: 'inherit',
      windowsHide: true,
    });
    runningApp = child;
    const startedAt = Date.now();
    child.on('error', (error) => {
      process.stderr.write(`API process could not start: ${error.message}\n`);
    });
    child.on('close', (code, signal) => {
      if (runningApp === child) runningApp = undefined;
      const intentionallyStopped = intentionalStops.has(child);
      intentionalStops.delete(child);
      if (!intentionallyStopped && !shuttingDown && (code !== 0 || signal !== null)) {
        if (Date.now() - startedAt >= 30_000) restartAttempts = 0;
        restartAttempts += 1;
        const delayMs = Math.min(maxRestartDelayMs, 1_000 * (2 ** Math.min(restartAttempts - 1, 5)));
        process.stderr.write(`API process exited unexpectedly (code ${code ?? 'none'}, signal ${signal ?? 'none'}); restarting in ${delayMs}ms (attempt ${restartAttempts}).\n`);
        retryTimer = setTimeout(() => {
          retryTimer = undefined;
          void restartApp();
        }, delayMs);
      }
    });
  });
  return restartChain;
}

const host = ts.createWatchCompilerHost(
  configPath,
  { ...parsed.options, noEmitOnError: true },
  ts.sys,
  ts.createEmitAndSemanticDiagnosticsBuilderProgram,
  reportDiagnostic,
  reportWatchStatus,
);
const originalAfterProgramCreate = host.afterProgramCreate;
host.afterProgramCreate = (builderProgram) => {
  originalAfterProgramCreate?.(builderProgram);
  const program = builderProgram.getProgram();
  const diagnostics = [
    ...program.getOptionsDiagnostics(),
    ...program.getSyntacticDiagnostics(),
    ...program.getGlobalDiagnostics(),
    ...program.getSemanticDiagnostics(),
  ];
  if (diagnostics.some((diagnostic) => diagnostic.category === ts.DiagnosticCategory.Error)) return;
  void restartApp();
};

const watchProgram = ts.createWatchProgram(host);

async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  restartVersion += 1;
  if (retryTimer) {
    clearTimeout(retryTimer);
    retryTimer = undefined;
  }
  watchProgram.close();
  const child = runningApp;
  runningApp = undefined;
  if (child) {
    intentionalStops.add(child);
    await stopApp(child);
  }
}

process.once('SIGINT', () => void shutdown());
process.once('SIGTERM', () => void shutdown());
