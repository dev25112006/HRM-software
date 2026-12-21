import assert from 'node:assert/strict';
import test from 'node:test';
import { readJsonResponse } from './http-response.ts';

test('reads valid payroll API JSON', async () => {
  assert.deepEqual(await readJsonResponse(Response.json([{ id: 'period-1' }]), 'Payroll failed'), [{ id: 'period-1' }]);
});

test('reports HTML API errors without throwing a JSON parser message', async () => {
  await assert.rejects(
    readJsonResponse(new Response('<!doctype html><title>Not found</title>', { status: 404, headers: { 'content-type': 'text/html' } }), 'Payroll failed'),
    /non-JSON response \(status 404\)/,
  );
});

test('uses a structured API validation message for JSON errors', async () => {
  await assert.rejects(readJsonResponse(Response.json({ message: ['Invalid period', 'Choose a full month'] }, { status: 400 }), 'Payroll failed'), /Invalid period, Choose a full month/);
});

test('reports malformed JSON from an API as a useful response error', async () => {
  await assert.rejects(readJsonResponse(new Response('{oops', { headers: { 'content-type': 'application/json' } }), 'Payroll failed'), /invalid JSON/);
});
