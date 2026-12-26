import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { REPORT_CATEGORIES, REPORT_CATEGORY_COLORS, REPORT_DEFINITIONS } from './report-catalogue.ts';

const dashboardSource = readFileSync(new URL('./ReportsDashboard.tsx', import.meta.url), 'utf8');

test('registers fourteen report categories and more than fifty functional report definitions', () => {
  assert.equal(REPORT_CATEGORIES.length, 14);
  assert.ok(REPORT_DEFINITIONS.length >= 56);
  assert.equal(new Set(REPORT_DEFINITIONS.map((report) => report.id)).size, REPORT_DEFINITIONS.length);
  for (const category of REPORT_CATEGORIES) {
    for (const id of category.reportIds) assert.ok(REPORT_DEFINITIONS.some((report) => report.id === id), `${category.id} references missing report ${id}`);
  }
});
test('does not count unsupported review, survey, satisfaction, feedback or recognition names as reports', () => {
  const titles = REPORT_DEFINITIONS.map((report) => report.title).join(' ').toLowerCase();
  for (const unsupported of ['performance review status', 'employee performance summary', 'goal completion report', 'appraisal cycle summary', 'employee feedback summary', 'recognition & appreciation report', 'employee satisfaction trends']) {
    assert.equal(titles.includes(unsupported), false, `${unsupported} must stay out of the functional catalogue`);
  }
  assert.deepEqual(REPORT_CATEGORIES.find((category) => category.id === 'performance')?.reportIds, []);
});

test('uses a distinct colorful treatment on every category card and makes the full card interactive', () => {
  const categoryIds = REPORT_CATEGORIES.map((category) => category.id);
  const cardColors = categoryIds.map((id) => REPORT_CATEGORY_COLORS[id]?.card);
  assert.ok(cardColors.every((color) => typeof color === 'string' && color.includes('bg-gradient-to-br')));
  assert.equal(new Set(cardColors).size, REPORT_CATEGORIES.length);
  assert.match(dashboardSource, /REPORT_CATEGORY_COLORS\[category\.id/);
  assert.match(dashboardSource, /<button key=\{category\.id\}[^>]*onClick=\{\(\) => selectSection\(category\.id\)\}/);
  assert.doesNotMatch(dashboardSource, /View reports/i);
});

test('keeps the Reports landing page free of overview metric requests and the old category introduction', () => {
  assert.doesNotMatch(dashboardSource, /API_PATHS\.overview/);
  assert.doesNotMatch(dashboardSource, /Report summary analytics/);
  assert.doesNotMatch(dashboardSource, /Open a category to explore reports/);
  assert.doesNotMatch(dashboardSource, /<h2[^>]*>Report categories<\/h2>/);
});

test('shows an immediate generating state, cancels stale report requests and avoids duplicate in-flight report loads', () => {
  assert.match(dashboardSource, /setLoading\(true\)/);
  assert.match(dashboardSource, /activeRequestController\.current\?\.abort\(\)/);
  assert.match(dashboardSource, /activeDataRequestKey\.current === dataRequestKey/);
  assert.match(dashboardSource, /aria-busy=\{selectedReport === report\.id && loading\}/);
  assert.match(dashboardSource, /Request completed in \$\{generationDurationMs\} ms/);
});
