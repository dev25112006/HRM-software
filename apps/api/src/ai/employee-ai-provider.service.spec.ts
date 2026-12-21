import { EmployeeAiProviderService } from './employee-ai-provider.service';

describe('EmployeeAiProviderService Gemini adapter', () => {
  const context = { category: 'employees', question: 'How many employees?', retrievedAt: '2026-12-08T00:00:00.000Z', data: { totalEmployees: 12 } };
  const originalFetch = global.fetch;

  afterEach(() => { global.fetch = originalFetch; });

  it('uses the official Gemini endpoint, keeps the key in the header, and records provider usage metadata', async () => {
    const request = jest.fn().mockResolvedValue(new Response(JSON.stringify({
      candidates: [{ content: { parts: [{ text: 'There are 12 employees.' }] } }],
      usageMetadata: { promptTokenCount: 25, candidatesTokenCount: 6, totalTokenCount: 31 },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    global.fetch = request as unknown as typeof fetch;
    const result = await new EmployeeAiProviderService().answerWithUsage(context, { provider: 'gemini', apiKey: 'gemini-secret-test-key', model: 'gemini-2.0-flash' });
    expect(request).toHaveBeenCalledWith('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent', expect.objectContaining({
      method: 'POST', headers: expect.objectContaining({ 'x-goog-api-key': 'gemini-secret-test-key' }),
    }));
    expect(request.mock.calls[0]?.[0]).not.toContain('gemini-secret-test-key');
    expect(result).toEqual({ answer: 'There are 12 employees.', model: 'gemini-2.0-flash', provider: 'gemini', inputTokens: 25, outputTokens: 6, totalTokens: 31 });
  });

  it('does not surface raw provider response details when the key is rejected', async () => {
    global.fetch = jest.fn().mockResolvedValue(new Response(JSON.stringify({ error: { message: 'private upstream detail' } }), { status: 403 })) as unknown as typeof fetch;
    await expect(new EmployeeAiProviderService().answerWithUsage(context, { provider: 'gemini', apiKey: 'gemini-secret-test-key', model: 'gemini-2.0-flash' })).rejects.toMatchObject({
      response: expect.objectContaining({ message: 'Gemini rejected the API key or access is restricted for this project.' }),
    });
  });

  it('maps rate limits and overloaded provider responses', async () => {
    global.fetch = jest.fn().mockResolvedValue(new Response('{}', { status: 429 }));
    await expect(new EmployeeAiProviderService().answerWithUsage(context, { provider: 'gemini', apiKey: 'gemini-secret-test-key', model: 'gemini-2.0-flash' })).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'AI_PROVIDER_RATE_LIMITED' }),
    });
    global.fetch = jest.fn().mockResolvedValue(new Response('{}', { status: 503 }));
    await expect(new EmployeeAiProviderService().answerWithUsage(context, { provider: 'gemini', apiKey: 'gemini-secret-test-key', model: 'gemini-2.0-flash' })).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'AI_PROVIDER_UNAVAILABLE' }),
    });
  });
});
