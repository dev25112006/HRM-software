const assert = require('node:assert/strict');
const { test } = require('node:test');
const { runWithWindowsEngineRetry } = require('./prisma-generation-retry.cjs');

const eprem = {
  status: 1,
  stderr: "EPERM: operation not permitted, rename 'query_engine-windows.dll.node.tmp' -> 'query_engine-windows.dll.node'",
};

test('retries an intermittent Windows engine rename failure and succeeds', async () => {
  let attempts = 0;
  const delays = [];
  const result = await runWithWindowsEngineRetry({
    isWindows: true,
    delaysMs: [10, 20],
    run: async () => (++attempts === 1 ? eprem : { status: 0, stdout: 'generated' }),
    wait: async (ms) => delays.push(ms),
  });
  assert.equal(result, 0);
  assert.equal(attempts, 2);
  assert.deepEqual(delays, [10]);
});

test('bounds persistent DLL-lock retries and reports exhaustion once', async () => {
  let attempts = 0;
  let exhaustionCount = 0;
  const result = await runWithWindowsEngineRetry({
    isWindows: true,
    delaysMs: [10, 20],
    run: async () => { attempts += 1; return eprem; },
    wait: async () => undefined,
    onExhausted: () => { exhaustionCount += 1; },
  });
  assert.equal(result, 1);
  assert.equal(attempts, 3);
  assert.equal(exhaustionCount, 1);
});

test('does not retry unrelated Prisma failures or non-Windows errors', async () => {
  let attempts = 0;
  const failure = { status: 1, stderr: 'Schema validation failed.' };
  const result = await runWithWindowsEngineRetry({
    isWindows: true,
    run: async () => { attempts += 1; return failure; },
    wait: async () => undefined,
  });
  assert.equal(result, 1);
  assert.equal(attempts, 1);

  attempts = 0;
  await runWithWindowsEngineRetry({
    isWindows: false,
    run: async () => { attempts += 1; return eprem; },
    wait: async () => undefined,
  });
  assert.equal(attempts, 1);
});
