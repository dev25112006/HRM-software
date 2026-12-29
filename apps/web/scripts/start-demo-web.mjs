import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const mode = process.argv[2];
const apiPorts = { accounts: 4000, subscriptions: 4001 };
const port = apiPorts[mode];
if (!port) throw new Error('Choose either accounts or subscriptions demo mode.');

const require = createRequire(import.meta.url);
const nextCli = require.resolve('next/dist/bin/next', { paths: [resolve(process.cwd())] });
const next = spawn(process.execPath, [nextCli, 'dev'], {
  stdio: 'inherit',
  env: { ...process.env, NEXT_PUBLIC_API_BASE_URL: `http://localhost:${port}` },
});

next.once('error', (error) => {
  console.error(`Unable to start the ${mode} demo web app (${error.name}).`);
  process.exitCode = 1;
});
next.once('exit', (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  else process.exitCode = code ?? 1;
});
