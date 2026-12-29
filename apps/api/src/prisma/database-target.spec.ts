import { sanitizedDatabaseTarget } from './database-target';

describe('sanitizedDatabaseTarget', () => {
  it('returns host, port, database, and schema without credentials or query secrets', () => {
    const result = sanitizedDatabaseTarget('postgresql://private-user:secret-pass@db.example.test:6432/people_pilot?schema=tenant_a&sslpassword=hidden');
    expect(result).toEqual({ host: 'db.example.test', port: '6432', database: 'people_pilot', schema: 'tenant_a' });
    expect(JSON.stringify(result)).not.toMatch(/private-user|secret-pass|sslpassword|hidden/);
  });

  it('uses PostgreSQL defaults for omitted port and schema', () => {
    expect(sanitizedDatabaseTarget('postgres://user:pass@localhost/hrm')).toEqual({ host: 'localhost', port: '5432', database: 'hrm', schema: 'public' });
  });

  it('does not leak an invalid connection value', () => {
    expect(sanitizedDatabaseTarget('not-a-url-with-password')).toEqual({ host: 'unknown', port: 'unknown', database: 'unknown', schema: 'public' });
  });
});
