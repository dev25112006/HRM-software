import assert from 'node:assert/strict';
import test from 'node:test';
import { selectSetupStep } from './setup-navigation.ts';

test('setup navigation updates the selected step immediately without changing progress', () => {
  const state = { currentStep: 1, completionPercent: 25, items: [{ step: 1 }, { step: 2 }] };
  const next = selectSetupStep(state, 2);
  assert.equal(next.currentStep, 2);
  assert.equal(next.completionPercent, 25);
  assert.equal(state.currentStep, 1);
});

test('setup navigation ignores invalid steps', () => {
  const state = { currentStep: 3 };
  assert.equal(selectSetupStep(state, 0), state);
  assert.equal(selectSetupStep(state, 1.5), state);
});
