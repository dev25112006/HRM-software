import assert from 'node:assert/strict';
import test from 'node:test';
import { registerHooks } from 'node:module';

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === './csv' && context.parentURL?.endsWith('/csv.test.mjs')) {
      return nextResolve(new URL('./csv.ts', context.parentURL).href, context);
    }
    return nextResolve(specifier, context);
  },
});

const { createUtf8CsvBlob } = await import('./csv.ts');

test('CSV downloads declare UTF-8 and preserve Hindi and currency text for spreadsheet apps', async () => {
  const blob = createUtf8CsvBlob('Employee,Amount\r\nकविता,₹1250.50');
  assert.equal(blob.type, 'text/csv;charset=utf-8');
  const bytes = new Uint8Array(await blob.arrayBuffer());
  assert.deepEqual([...bytes.slice(0, 3)], [0xef, 0xbb, 0xbf]);
  assert.equal(await blob.text(), 'Employee,Amount\r\nकविता,₹1250.50');
});
