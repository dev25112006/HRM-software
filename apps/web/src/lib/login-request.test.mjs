import assert from 'node:assert/strict';
import test from 'node:test';
import { createLoginRequestPayload, LOGIN_PASSWORD_MAX_LENGTH, LoginRequestValidationError, REMEMBER_ME_DEFAULT } from './login-request.ts';

test('Remember Me is opt-in and omitted preferences create a session-only login request', () => {
  assert.equal(REMEMBER_ME_DEFAULT, false);
  assert.equal(createLoginRequestPayload('person@example.com', 'password').rememberMe, false);
  assert.equal(createLoginRequestPayload('person@example.com', 'password', true).rememberMe, true);
  assert.equal(createLoginRequestPayload('person@example.com', 'password', false).rememberMe, false);
});

test('builds the login payload with the exact password and remember-me value', () => {
  const payload = createLoginRequestPayload('person@example.com', 'correct horse battery staple', false);

  assert.deepEqual(payload, {
    email: 'person@example.com',
    password: 'correct horse battery staple',
    rememberMe: false,
  });
  assert.equal(JSON.parse(JSON.stringify(payload)).password, 'correct horse battery staple');
});

test('rejects a password longer than the backend limit before constructing a request payload', () => {
  assert.throws(
    () => createLoginRequestPayload('person@example.com', 'x'.repeat(LOGIN_PASSWORD_MAX_LENGTH + 1)),
    LoginRequestValidationError,
  );
});

test('rejects malformed non-string password values instead of serializing them', () => {
  for (const password of [{ password: 'hidden' }, ['unexpected'], 123, null]) {
    assert.throws(
      () => createLoginRequestPayload('person@example.com', password),
      LoginRequestValidationError,
    );
  }
});

test('accepts a password exactly at the backend limit', () => {
  assert.equal(createLoginRequestPayload('person@example.com', 'x'.repeat(LOGIN_PASSWORD_MAX_LENGTH)).password.length, LOGIN_PASSWORD_MAX_LENGTH);
});
