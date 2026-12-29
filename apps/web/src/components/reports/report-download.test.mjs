import assert from 'node:assert/strict';
import test from 'node:test';
import { runReportDownload } from './report-download.mjs';

test('download lifecycle clears its busy state after success and allows another download', async () => {
  const events = [];
  const run = () => runReportDownload({
    fetchFile: async () => ({ blob: new Blob(['report']), filename: 'report.csv' }),
    triggerDownload: ({ filename }) => events.push(`trigger:${filename}`),
    onStart: () => events.push('start'),
    onSuccess: () => events.push('success'),
    onFinish: () => events.push('finish'),
  });

  assert.equal(await run(), true);
  assert.equal(await run(), true);
  assert.deepEqual(events, ['start', 'trigger:report.csv', 'success', 'finish', 'start', 'trigger:report.csv', 'success', 'finish']);
});

test('download lifecycle clears its busy state after request and browser preparation failures', async () => {
  const finishes = [];
  const errors = [];
  const failedRequest = await runReportDownload({
    fetchFile: async () => { throw new Error('network unavailable'); },
    triggerDownload: () => assert.fail('download must not trigger after a request error'),
    onError: (cause) => errors.push(cause.message),
    onFinish: () => finishes.push('request'),
  });
  const failedPreparation = await runReportDownload({
    fetchFile: async () => ({ blob: new Blob(['report']), filename: 'report.csv' }),
    triggerDownload: () => { throw new Error('browser download preparation failed'); },
    onError: (cause) => errors.push(cause.message),
    onFinish: () => finishes.push('prepare'),
  });

  assert.equal(failedRequest, false);
  assert.equal(failedPreparation, false);
  assert.deepEqual(finishes, ['request', 'prepare']);
  assert.deepEqual(errors, ['network unavailable', 'browser download preparation failed']);
});

test('empty and unsupported files cannot produce a success state', async () => {
  let success = false;
  let finished = false;
  const downloaded = await runReportDownload({
    fetchFile: async () => ({ blob: new Blob([]), filename: '' }),
    triggerDownload: () => assert.fail('empty exports must not trigger a browser download'),
    onSuccess: () => { success = true; },
    onFinish: () => { finished = true; },
  });
  assert.equal(downloaded, false);
  assert.equal(success, false);
  assert.equal(finished, true);
});
