import test from 'node:test';
import assert from 'node:assert/strict';
import { canManageRecruitment } from './recruitment-access.ts';

test('job management controls require both an authorized role and permission', () => {
  assert.equal(canManageRecruitment('org_admin', ['recruitment.manage.job-openings']), true);
  assert.equal(canManageRecruitment('hr_manager', ['recruitment.manage.job-openings']), true);
  assert.equal(canManageRecruitment('employee', ['recruitment.manage.job-openings']), false);
  assert.equal(canManageRecruitment('hr_manager', ['recruitment.view.job-openings']), false);
  assert.equal(canManageRecruitment('org_admin', []), false);
});
