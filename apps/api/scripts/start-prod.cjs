#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { childEnvironment } = require('../../deployment/child-env.cjs');

const apiRoot = path.resolve(__dirname, '..');
const distRoot = path.join(apiRoot, 'dist');
const ignoredDirectories = new Set(['node_modules', 'test', 'tests', '__tests__', 'coverage']);
const nestBootstrapPattern = /NestFactory\s*\.\s*(?:create|createApplicationContext)\s*\(/;

function findNestEntries(directory, found = []) {
  let entries;
  try {
    entries = fs.readdirSync(directory, { withFileTypes: true });
  } catch (error) {
    if (error && error.code === 'ENOENT') return found;
    throw error;
  }

  for (const entry of entries) {
    const absolutePath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      if (!ignoredDirectories.has(entry.name)) findNestEntries(absolutePath, found);
      continue;
    }
    if (!entry.isFile() || entry.name !== 'main.js') continue;

    const source = fs.readFileSync(absolutePath, 'utf8');
    if (nestBootstrapPattern.test(source)) found.push(absolutePath);
  }

  return found;
}

function selectEntryPoint(candidates) {
  const preferred = [path.join(distRoot, 'main.js'), path.join(distRoot, 'src', 'main.js')];
  for (const candidate of preferred) {
    if (candidates.includes(candidate)) return candidate;
  }
  if (candidates.length === 1) return candidates[0];
  if (candidates.length > 1) {
    throw new Error(`Found multiple Nest application entry points under ${distRoot}:\n${candidates.map((file) => `  - ${path.relative(distRoot, file)}`).join('\n')}`);
  }
  throw new Error(`No compiled Nest application entry point was found under ${distRoot}. Build the API first and ensure its output contains main.js with a NestFactory bootstrap.`);
}

let entryPoint;
try {
  entryPoint = selectEntryPoint(findNestEntries(distRoot));
} catch (error) {
  process.stderr.write(`[api-start] ${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
}

process.stdout.write(`[api-start] Starting ${path.relative(apiRoot, entryPoint)}\n`);
const child = spawn(process.execPath, [entryPoint], {
  cwd: apiRoot,
  env: childEnvironment(process.env),
  stdio: 'inherit',
});

let shuttingDown = false;
const forwardSignal = (signal) => {
  if (shuttingDown) return;
  shuttingDown = true;
  process.stderr.write(`${JSON.stringify({ event: 'api.launcher.signal_received', signal })}\n`);
  if (child.exitCode === null && child.signalCode === null) child.kill(signal);
};
process.on('SIGINT', forwardSignal);
process.on('SIGTERM', forwardSignal);

child.once('error', (error) => {
  process.stderr.write(`[api-start] Could not launch the compiled API: ${error.message}\n`);
  process.exitCode = 1;
});
child.once('exit', (code, signal) => {
  process.off('SIGINT', forwardSignal);
  process.off('SIGTERM', forwardSignal);
  process.stdout.write(`${JSON.stringify({ event: 'api.launcher.child_exit', code, signal })}\n`);
  if (signal) {
    process.exitCode = signal === 'SIGINT' ? 130 : signal === 'SIGTERM' ? 143 : 1;
    return;
  }
  process.exitCode = code ?? 1;
});
