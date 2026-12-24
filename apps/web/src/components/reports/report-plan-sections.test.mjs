import assert from 'node:assert/strict';
import { basicReportSections } from './report-plan-sections.ts';

const professional = basicReportSections(['employees', 'attendance', 'leave', 'reports']);
assert.deepEqual(professional, ['workforce', 'attendance', 'leave']);
assert.equal(professional.includes('payroll'), false);
assert.equal(professional.includes('recruitment'), false);

assert.deepEqual(basicReportSections(null), ['workforce', 'attendance', 'leave', 'documents', 'helpdesk', 'onboarding']);
console.log('report plan section tests passed');
