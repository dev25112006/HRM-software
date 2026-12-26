import test from 'node:test';
import assert from 'node:assert/strict';
import { REPORT_CATEGORIES, REPORT_DEFINITIONS } from './report-catalogue.ts';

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
