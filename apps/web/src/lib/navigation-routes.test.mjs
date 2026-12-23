import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const appDir = resolve(here, '../app');
const navSources = [
  resolve(here, '../components/layout/Sidebar.tsx'),
  resolve(appDir, 'platform/layout.tsx'),
];

function hasRoutePage(directory, segments, index = 0) {
  if (index === segments.length) {
    return ['page.tsx', 'page.ts', 'page.jsx', 'page.js'].some((file) => existsSync(resolve(directory, file)));
  }

  const segment = segments[index];
  return readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .filter((entry) => entry.name === segment || (entry.name.startsWith('[') && entry.name.endsWith(']')))
    .some((entry) => hasRoutePage(resolve(directory, entry.name), segments, index + 1));
}

test('every sidebar href resolves to an application page', () => {
  const hrefs = [...new Set(navSources.flatMap((path) => [...readFileSync(path, 'utf8').matchAll(/href:\s*'([^']+)'/g)].map((match) => match[1])))];
  const missing = hrefs.filter((href) => !hasRoutePage(appDir, href.split('/').filter(Boolean)));
  assert.deepEqual(missing, [], `Navigation links without a page: ${missing.join(', ')}`);
});

test('the generic single-segment route produces a real 404 for unknown sections', () => {
  const source = readFileSync(resolve(appDir, '[section]/page.tsx'), 'utf8');
  assert.match(source, /import\s*\{\s*notFound\s*\}\s*from\s*['"]next\/navigation['"]/);
  assert.match(source, /notFound\(\)/);
});
