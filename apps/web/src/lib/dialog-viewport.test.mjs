import assert from 'node:assert/strict';
import test from 'node:test';
import { registerHooks } from 'node:module';

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === './dialog-viewport' && context.parentURL?.endsWith('/dialog-viewport.test.mjs')) {
      return nextResolve(new URL('./dialog-viewport.ts', context.parentURL).href, context);
    }
    return nextResolve(specifier, context);
  },
});

const { DIALOG_OVERLAY_SCROLL, DIALOG_PANEL_SCROLL } = await import('./dialog-viewport.ts');

test('dialog layouts keep overlays scrollable and constrain panels to the dynamic viewport', () => {
  assert.match(DIALOG_OVERLAY_SCROLL, /overflow-y-auto/);
  assert.match(DIALOG_PANEL_SCROLL, /max-h-\[calc\(100dvh_-_2rem\)\]/);
  assert.match(DIALOG_PANEL_SCROLL, /overflow-y-auto/);
  assert.match(DIALOG_PANEL_SCROLL, /min-w-0/);
});
