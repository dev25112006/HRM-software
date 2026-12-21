import { resolveHttpBinding } from './http-binding';

describe('HTTP binding configuration', () => {
  it('binds to all interfaces and honors Render PORT over local API_PORT', () => {
    expect(resolveHttpBinding({ PORT: '12345', API_PORT: '4000' })).toEqual({ port: 12345, host: '0.0.0.0' });
  });

  it('uses API_PORT only as a local fallback and rejects invalid ports', () => {
    expect(resolveHttpBinding({ API_PORT: '4200' })).toEqual({ port: 4200, host: '0.0.0.0' });
    expect(() => resolveHttpBinding({ PORT: 'invalid' })).toThrow('PORT must be a valid TCP port.');
  });
});
