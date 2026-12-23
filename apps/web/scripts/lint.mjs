import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

const eslint = resolve(process.cwd(), 'node_modules/eslint/bin/eslint.js');
const result = spawnSync(process.execPath, [eslint, 'src', '--cache', '--cache-location', '.cache/eslint/web'], {
  env: { ...process.env, ESLINT_USE_FLAT_CONFIG: 'false' },
  stdio: 'inherit',
});

process.exit(result.status ?? 1);
