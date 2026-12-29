import test from 'node:test';
import assert from 'node:assert/strict';
import { dashboardWidgetUrl } from './dashboard-widget-request.ts';

test('builds an employee directory URL without corrupting its pagination query', () => {
  const url = dashboardWidgetUrl('/employees?page=1', 'pageSize=5');
  assert.equal(url, '/employees?page=1&pageSize=5');
  assert.deepEqual([...new URLSearchParams(url.split('?')[1])], [['page', '1'], ['pageSize', '5']]);
});

test('query values replace same-name path parameters and empty input adds no question mark', () => {
  assert.equal(dashboardWidgetUrl('/reports/attendance?from=old&to=old', 'from=2026-12-01&to=2026-12-28'), '/reports/attendance?from=2026-12-01&to=2026-12-28');
  assert.equal(dashboardWidgetUrl('/employees', ''), '/employees');
});
