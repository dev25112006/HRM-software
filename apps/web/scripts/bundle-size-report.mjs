import { readFile, stat } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const output = path.join(root, process.env.HRM_NEXT_DIST_DIR || '.next-production');
const manifest = JSON.parse(await readFile(path.join(output, 'app-build-manifest.json'), 'utf8'));
const routes = {
  adminHrDashboard: '/dashboard/page',
  employeeDashboard: '/employee/dashboard/page',
  employees: '/employees/page',
  attendance: '/attendance/page',
  payroll: '/payroll/page',
};

for (const [name, route] of Object.entries(routes)) {
  const files = [...new Set((manifest.pages[route] ?? []).filter((file) => file.endsWith('.js')))];
  let rawBytes = 0;
  let gzipBytes = 0;
  for (const file of files) {
    const contents = await readFile(path.join(output, file));
    rawBytes += contents.byteLength;
    gzipBytes += gzipSync(contents).byteLength;
  }
  process.stdout.write(`${JSON.stringify({ route: name, javascriptFiles: files.length, rawBytes, gzipBytes })}\n`);
}
