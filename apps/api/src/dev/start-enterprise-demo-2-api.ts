import { config } from 'dotenv';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:net';
import { resolve } from 'node:path';

const apiRoot = resolve(__dirname, '..', '..');
config({ path: resolve(apiRoot, '..', '..', '.env') });
const demoConfig = config({ path: resolve(apiRoot, '.env.demo-subscriptions.local'), override: true });
if (demoConfig.error) throw new Error('Enterprise Demo 2 local API config is unavailable.');

const databaseUrl = new URL(process.env.DATABASE_URL ?? '');
const databaseName = decodeURIComponent(databaseUrl.pathname.replace(/^\/+/, '')).toLowerCase();
const databaseSchema = databaseUrl.searchParams.get('schema') ?? 'public';
if (process.env.NODE_ENV !== 'development' || process.env.ALLOW_PEOPLE_PILOT_DEMO_SEED !== 'YES' || databaseUrl.hostname !== '127.0.0.1' || databaseUrl.port !== '15432' || databaseName !== 'hrm_demo_subscriptions' || databaseSchema !== 'public') {
  throw new Error('Refusing to start the demo API outside the exact authorized loopback hrm_demo_subscriptions database.');
}

// Bind to loopback and override the root .env database only in this process;
// never edit that file. The Enterprise Demo web app targets 4001 by default.
const port = Number(process.env.DEMO_API_PORT ?? 4001);
if (port !== 4001) throw new Error('DEMO_API_PORT must be 4001 for Enterprise Demo 2.');
process.env.PORT = String(port);
process.env.API_PORT = String(port);
process.env.API_HOST = '127.0.0.1';

async function assertDemoPortAvailable(host: string, targetPort: number): Promise<void> {
  const probe = createServer();
  await new Promise<void>((resolveProbe, rejectProbe) => {
    probe.once('error', rejectProbe);
    probe.listen(targetPort, host, () => probe.close((error) => error ? rejectProbe(error) : resolveProbe()));
  }).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'EADDRINUSE') throw error;
    let ownerDetails = ` Use 'netstat -ano | findstr :${targetPort}' to identify the PID, then 'Get-Process -Id <PID>' before stopping anything.`;
    if (process.platform === 'win32') {
      try {
        const connections = execFileSync('netstat.exe', ['-ano', '-p', 'tcp'], { encoding: 'utf8', windowsHide: true });
        const pids = [...new Set(connections.split(/\r?\n/).flatMap((line) => {
          const [protocol, localAddress, , , pid] = line.trim().split(/\s+/);
          return protocol === 'TCP' && localAddress === `${host}:${targetPort}` && /^\d+$/.test(pid ?? '') && pid !== '0' ? [pid] : [];
        }))];
        if (pids.length) ownerDetails = ` Listener PID${pids.length === 1 ? '' : 's'}: ${pids.join(', ')}.`;
      } catch {
        // The port conflict remains actionable even if Windows cannot report its owner.
      }
    }
    throw new Error(`Enterprise Demo API cannot start: ${host}:${targetPort} is already in use.${ownerDetails} Stop only a confirmed duplicate API before retrying.`);
  });
}

void (async () => {
  await assertDemoPortAvailable('127.0.0.1', port);
  console.log(`Starting the local subscription demo API on 127.0.0.1:${port} using hrm_demo_subscriptions.`);
  await import('../main');
})();
