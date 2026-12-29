
import { createRequire } from 'node:module';

const requireFromHere = createRequire(__filename);

const { childEnvironment } = requireFromHere(
  '../../../deployment/child-env.cjs',
) as {
  childEnvironment: (
    parentEnvironment: NodeJS.ProcessEnv,
    overrides?: NodeJS.ProcessEnv,
  ) => NodeJS.ProcessEnv;
};

describe('deployment child process environment', () => {
  it('inherits Render configuration and applies intentional service overrides', () => {
    const env = childEnvironment(
      {
        DATABASE_URL: 'postgresql://user:secret@db:5432/app',
        PORT: '10000',
      },
      {
        PORT: '4000',
        API_HOST: '0.0.0.0',
      },
    );

    expect(env.DATABASE_URL).toBe('postgresql://user:secret@db:5432/app');
    expect(env.PORT).toBe('4000');
    expect(env.API_HOST).toBe('0.0.0.0');
  });
});
