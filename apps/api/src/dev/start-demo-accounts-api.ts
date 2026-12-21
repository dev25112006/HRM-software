import { config } from 'dotenv';
import { createServer } from 'node:net';
import { resolve } from 'node:path';

const apiRoot = resolve(__dirname, '..', '..');
config({ path: resolve(apiRoot, '..', '..', '.env'), override: true });
const demoConfig = config({ path: resolve(apiRoot, '.env.demo-accounts.local'), override: true });
if (demoConfig.error) throw new Error('Demo accounts local API configuration is unavailable.');

const databaseUrl = new URL(process.env.DATABASE_URL ?? '');
const databaseName = decodeURIComponent(databaseUrl.pathname.replace(/^\/+/, '')).toLowerCase();
if (process.env.NODE_ENV !== 'development' || !['localhost', '127.0.0.1', '[::1]'].includes(databaseUrl.hostname) || databaseName !== 'hrm_dev') {
  throw new Error('Refusing to start the demo accounts API outside the local hrm_dev database.');
}

const port = Number(process.env.DEMO_API_PORT ?? 4000);
if (port !== 4000) throw new Error('Demo accounts API must use port 4000.');
process.env.PORT = String(port);
process.env.API_PORT = String(port);
process.env.API_HOST = '127.0.0.1';

async function assertDemoPortAvailable(host: string, targetPort: number): Promise<void> {
  const probe = createServer();
  await new Promise<void>((resolveProbe, rejectProbe) => {
    probe.once('error', rejectProbe);
    probe.listen(targetPort, host, () => probe.close((error) => error ? rejectProbe(error) : resolveProbe()));
  }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'EADDRINUSE') throw new Error(`Demo accounts API cannot start: ${host}:${targetPort} is already in use.`);
    throw error;
  });
}

void (async () => {
  await assertDemoPortAvailable('127.0.0.1', port);
  console.log(`Starting the local demo accounts API on 127.0.0.1:${port} using hrm_dev.`);
  await import('../main');
})();
