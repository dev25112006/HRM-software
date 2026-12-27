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

test('primary email settings remain linked from Settings without a duplicate sidebar item', () => {
  const sidebar = readFileSync(resolve(here, '../components/layout/Sidebar.tsx'), 'utf8');
  const settingsPage = readFileSync(resolve(appDir, 'settings/page.tsx'), 'utf8');
  const settingsNav = sidebar.match(/export const settingsNav: NavItem\[\] = \[([\s\S]*?)\];/)?.[1] ?? '';
  assert.match(settingsNav, /href: '\/settings', label: 'Settings'/);
  assert.doesNotMatch(settingsNav, /\/settings\/email|Email Settings/);
  assert.match(settingsPage, /name: 'Email Settings', href: '\/settings\/email'/);
  assert.equal(hasRoutePage(appDir, ['settings', 'email']), true);
});

test('the sidebar waits for authentication but does not hide role navigation while tenant preferences load', () => {
  const appShell = readFileSync(resolve(here, '../components/layout/AppShell.tsx'), 'utf8');
  const sidebar = readFileSync(resolve(here, '../components/layout/Sidebar.tsx'), 'utf8');
  assert.match(appShell, /loading=\{authLoading \|\| !user\}/);
  assert.match(sidebar, /const navigationLoading = loading/);
  assert.doesNotMatch(sidebar, /const navigationLoading = loading \|\| preferenceLoading/);
  assert.match(sidebar, /Loading your permitted modules/);
  assert.match(sidebar, /navigationLoading \? \[\] : roleNavigation\.filter\(preferenceAllowed\)/);
});

test('organization setup remains reachable without taking over the dashboard', () => {
  const appShell = readFileSync(resolve(here, '../components/layout/AppShell.tsx'), 'utf8');
  const topbar = readFileSync(resolve(here, '../components/layout/Topbar.tsx'), 'utf8');
  assert.doesNotMatch(appShell, /router\.replace\(['"]\/setup['"]\)/);
  assert.match(topbar, /href="\/setup"/);
  assert.equal(hasRoutePage(appDir, ['setup']), true);
});

test('attendance shifts stay nested and company features share one hub entry', () => {
  const sidebar = readFileSync(resolve(here, '../components/layout/Sidebar.tsx'), 'utf8');
  assert.match(sidebar, /href: '\/company', label: 'Company Hub'/);
  assert.doesNotMatch(sidebar, /href: '\/attendance\/shifts'/);
  assert.doesNotMatch(sidebar, /href: '\/policies'|href: '\/engagement'|href: '\/documents'/);
  assert.equal(hasRoutePage(appDir, ['company']), true);
  assert.equal(hasRoutePage(appDir, ['hub']), true);
  assert.equal(hasRoutePage(appDir, ['attendance', 'shifts']), true);
  const documentRoute = readFileSync(resolve(appDir, 'documents/page.tsx'), 'utf8');
  assert.match(documentRoute, /documentSection/);
  assert.match(readFileSync(resolve(appDir, 'documents/requirements/page.tsx'), 'utf8'), /section=documents&documentSection=requirements/);
  assert.match(readFileSync(resolve(appDir, 'documents/reports/page.tsx'), 'utf8'), /section=documents&documentSection=reports/);
});
