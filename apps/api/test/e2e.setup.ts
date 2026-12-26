import { resolve } from 'node:path';
import { loadIntegrationTestEnvironment } from '../src/config/integration-test-environment';

const repositoryRoot = resolve(__dirname, '..', '..', '..');
loadIntegrationTestEnvironment({
  testEnvPath: resolve(repositoryRoot, '.env.test'),
  fallbackEnvPath: resolve(repositoryRoot, '.env'),
});

if (process.env.NODE_ENV && process.env.NODE_ENV !== 'development' && process.env.NODE_ENV !== 'test') {
  throw new Error('E2E preflight: NODE_ENV must be development or test');
}

process.env.NODE_ENV = 'test';
