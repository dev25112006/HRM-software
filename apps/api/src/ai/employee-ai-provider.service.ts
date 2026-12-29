import {
  BadGatewayException,
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';

export type AiContext = {
  category: string;
  question: string;
  retrievedAt: string;
  data: unknown;
  freshness?: string;
};
export type AiProviderAnswer = { answer: string; model: string; provider?: AiProviderKey; inputTokens?: number; outputTokens?: number; totalTokens?: number };
export type AiProviderKey = 'gemini' | 'openai-compatible';
export type AiProviderOverride = { provider?: AiProviderKey; endpoint?: string; apiKey: string; model: string };
export type AiProviderTestResult = { success: true; provider: 'gemini' | 'openai-compatible'; model: string; latencyMs: number; message: string };

const PROVIDER_FIELDS = ['AI_PROVIDER_URL', 'AI_PROVIDER_API_KEY', 'AI_PROVIDER_MODEL'] as const;

export function getAiProviderConfigurationStatus(env: NodeJS.ProcessEnv = process.env) {
  const endpoint = env.AI_PROVIDER_URL?.trim();
  const apiKey = env.AI_PROVIDER_API_KEY?.trim();
  const model = env.AI_PROVIDER_MODEL?.trim();
  let endpointValid = false;
  try {
    const parsed = new URL(endpoint ?? '');
    endpointValid = parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    endpointValid = false;
  }
  const missingFields = PROVIDER_FIELDS.filter((field) => !env[field]?.trim());
  return {
    configured: missingFields.length === 0 && endpointValid,
    source: 'server_environment' as const,
    endpointConfigured: Boolean(endpoint),
    endpointValid,
    credentialConfigured: Boolean(apiKey),
    modelConfigured: Boolean(model),
    model: model || null,
    missingFields,
  };
}

type ProviderError = { code?: unknown; type?: unknown; message?: unknown };

@Injectable()
export class EmployeeAiProviderService {
  private readonly endpoint = process.env.AI_PROVIDER_URL?.trim().replace(/\/$/, '');
  private readonly apiKey = process.env.AI_PROVIDER_API_KEY?.trim();
  private readonly model = process.env.AI_PROVIDER_MODEL?.trim();

  isConfigured(): boolean {
    return getAiProviderConfigurationStatus({
      AI_PROVIDER_URL: this.endpoint,
      AI_PROVIDER_API_KEY: this.apiKey,
      AI_PROVIDER_MODEL: this.model,
    }).configured;
  }

  configurationStatus() {
    return getAiProviderConfigurationStatus({
      AI_PROVIDER_URL: this.endpoint,
      AI_PROVIDER_API_KEY: this.apiKey,
      AI_PROVIDER_MODEL: this.model,
    });
  }

  async geminiModels(apiKey: string) {
    const endpoint = (process.env.GEMINI_API_BASE_URL ?? 'https://generativelanguage.googleapis.com').trim().replace(/\/$/, '');
    try {
      const parsed = new URL(endpoint);
      if (parsed.protocol !== 'https:' || parsed.hostname !== 'generativelanguage.googleapis.com') throw new Error();
    } catch {
      throw new BadGatewayException({ code: 'AI_PROVIDER_CONFIGURATION_INVALID', message: 'The Gemini API endpoint must use Google’s official HTTPS API host.' });
    }
    let response: Response;
    try { response = await fetch(`${endpoint}/v1beta/models`, { headers: { 'x-goog-api-key': apiKey }, signal: AbortSignal.timeout(15_000) }); }
    catch { throw new ServiceUnavailableException({ code: 'AI_PROVIDER_UNAVAILABLE', message: 'Google Gemini could not be reached. Retry in a moment.' }); }
    if (!response.ok) {
      if (response.status === 401 || response.status === 403) throw new BadGatewayException({ code: 'AI_PROVIDER_INVALID_CREDENTIALS', message: 'Google Gemini rejected the API key. Check the key in Eli settings.' });
      if (response.status === 429) throw new HttpException({ code: 'AI_PROVIDER_RATE_LIMITED', message: 'Google Gemini is rate limiting requests. Wait briefly, then retry.' }, HttpStatus.TOO_MANY_REQUESTS);
      throw new BadGatewayException({ code: 'AI_PROVIDER_CONFIGURATION_INVALID', message: 'Google Gemini could not list available models for this API key.' });
    }
    const body = await response.json() as { models?: Array<{ name?: string; supportedGenerationMethods?: string[] }> };
    return (body.models ?? []).filter((model) => model.name && model.supportedGenerationMethods?.includes('generateContent'))
      .map((model) => model.name!.replace(/^models\//, '')).filter((name) => /^[a-zA-Z0-9._-]{1,160}$/.test(name)).sort();
  }

  private async geminiFetch(url: string, apiKey: string, init: RequestInit, timeoutMs = 30_000): Promise<Response> {
    for (let attempt = 0; attempt < 3; attempt++) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const response = await fetch(url, { ...init, headers: { ...(init.headers ?? {}), 'x-goog-api-key': apiKey }, signal: controller.signal });
        clearTimeout(timeout);
        if (response.ok || (response.status !== 429 && response.status < 500)) return response;
        if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, (400 * (attempt + 1)) + Math.floor(Math.random() * 200)));
        else return response;
      } catch (error) {
        clearTimeout(timeout);
        if (error instanceof Error && error.name === 'AbortError') throw new ServiceUnavailableException({ code: 'AI_PROVIDER_TIMEOUT', message: 'Google Gemini did not respond before the timeout. Retry in a moment.' });
        if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, (400 * (attempt + 1)) + Math.floor(Math.random() * 200)));
        else throw new ServiceUnavailableException({ code: 'AI_PROVIDER_UNAVAILABLE', message: 'Google Gemini could not be reached. Retry in a moment.' });
      }
    }
    throw new ServiceUnavailableException({ code: 'AI_PROVIDER_UNAVAILABLE', message: 'Google Gemini could not be reached. Retry in a moment.' });
  }

  async testConnection(override: AiProviderOverride): Promise<AiProviderTestResult> {
    const started = Date.now();
    if (override.provider === 'gemini') {
      const apiKey = override.apiKey.trim();
      const model = override.model.trim();
      if (!apiKey) throw new BadRequestException({ code: 'AI_PROVIDER_API_KEY_REQUIRED', message: 'Enter an API key for Google Gemini.' });
      if (!model || !/^[a-zA-Z0-9._-]{1,160}$/.test(model)) throw new BadRequestException({ code: 'AI_PROVIDER_MODEL_INVALID', message: 'Enter a valid Gemini model identifier.' });
      const endpoint = 'https://generativelanguage.googleapis.com';
      const response = await this.geminiFetch(`${endpoint}/v1beta/models/${encodeURIComponent(model)}:generateContent`, apiKey, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: 'Reply with exactly one word: OK' }] }],
          generationConfig: { temperature: 0, maxOutputTokens: 8 },
        }),
      }, 15_000);
      if (!response.ok) return this.geminiProviderError(response);
      let body: { candidates?: Array<{ content?: { parts?: Array<{ text?: unknown }> } }> };
      try { body = await response.json() as typeof body; } catch {
        throw new BadGatewayException({ code: 'AI_PROVIDER_INVALID_RESPONSE', message: 'Google Gemini returned an unreadable response.' });
      }
      const answer = body.candidates?.[0]?.content?.parts?.map((part) => typeof part.text === 'string' ? part.text : '').join('').trim();
      if (!answer) throw new BadGatewayException({ code: 'AI_PROVIDER_INVALID_RESPONSE', message: 'Google Gemini returned no usable answer.' });
      return { success: true, provider: 'gemini', model, latencyMs: Date.now() - started, message: 'Gemini generation access verified.' };
    }
    const result = await this.answerWithUsage({ category: 'connection_test', question: 'Respond with exactly one word: OK', retrievedAt: new Date().toISOString(), data: {} }, override);
    return { success: true, provider: 'openai-compatible', model: result.model, latencyMs: Date.now() - started, message: 'Provider generation access verified.' };
  }

  private geminiProviderError(response: Response): never {
    if (response.status === 400) throw new BadGatewayException({ code: 'AI_PROVIDER_INVALID_CREDENTIALS', message: 'The Gemini API key or request configuration is invalid.' });
    if (response.status === 401 || response.status === 403) throw new BadGatewayException({ code: 'AI_PROVIDER_INVALID_CREDENTIALS', message: 'Gemini rejected the API key or access is restricted for this project.' });
    if (response.status === 404) throw new BadGatewayException({ code: 'AI_PROVIDER_UNSUPPORTED_MODEL', message: 'The selected Gemini model is unavailable or does not support content generation.' });
    if (response.status === 429) throw new HttpException({ code: 'AI_PROVIDER_RATE_LIMITED', message: 'Gemini quota or rate limits were exceeded. Wait briefly, then retry.' }, HttpStatus.TOO_MANY_REQUESTS);
    if (response.status >= 500) throw new ServiceUnavailableException({ code: 'AI_PROVIDER_UNAVAILABLE', message: 'Google Gemini is temporarily overloaded or unavailable. Retry in a moment.' });
    throw new BadGatewayException({ code: 'AI_PROVIDER_CONFIGURATION_INVALID', message: 'Google Gemini rejected the request configuration.' });
  }

  private notConfigured(): never {
    throw new ServiceUnavailableException({
      code: 'AI_PROVIDER_NOT_CONFIGURED',
      message: 'The platform AI provider is not configured. Ask a platform administrator to set AI_PROVIDER_URL, AI_PROVIDER_API_KEY, and AI_PROVIDER_MODEL in the API server environment, then restart the API.',
    });
  }

  private async providerError(response: Response): Promise<never> {
    let details: ProviderError = {};
    try {
      const body = await response.json() as { error?: ProviderError };
      details = body?.error ?? {};
    } catch {
      // Provider error bodies are deliberately not returned or logged.
    }
    const code = typeof details.code === 'string' ? details.code.toLowerCase() : '';
    const type = typeof details.type === 'string' ? details.type.toLowerCase() : '';
    const message = typeof details.message === 'string' ? details.message.toLowerCase() : '';
    const unsupportedModel = /model/.test(`${code} ${type} ${message}`)
      && /(not found|unsupported|does not exist|unknown|invalid|unavailable)/.test(`${code} ${type} ${message}`);

    if (response.status === 401 || response.status === 403) {
      throw new BadGatewayException({
        code: 'AI_PROVIDER_INVALID_CREDENTIALS',
        message: 'The configured AI provider rejected its credentials. Ask a platform administrator to update the API server secret and restart the API.',
      });
    }
    if (response.status === 429) {
      throw new HttpException({
        code: 'AI_PROVIDER_RATE_LIMITED',
        message: 'The AI provider is rate limiting requests. Wait briefly, then retry.',
      }, HttpStatus.TOO_MANY_REQUESTS);
    }
    if (unsupportedModel) {
      throw new BadGatewayException({
        code: 'AI_PROVIDER_UNSUPPORTED_MODEL',
        message: 'The selected AI model is not available from the configured provider. Ask a platform administrator to verify AI_PROVIDER_MODEL.',
      });
    }
    if (response.status === 404) {
      throw new BadGatewayException({
        code: 'AI_PROVIDER_CONFIGURATION_INVALID',
        message: 'The configured AI provider endpoint was not found. Ask a platform administrator to verify AI_PROVIDER_URL.',
      });
    }
    if (response.status >= 500) {
      throw new ServiceUnavailableException({
        code: 'AI_PROVIDER_UNAVAILABLE',
        message: 'The AI provider is temporarily unavailable. Retry in a moment.',
      });
    }
    throw new BadGatewayException({
      code: 'AI_PROVIDER_CONFIGURATION_INVALID',
      message: 'The AI provider rejected the request configuration. Ask a platform administrator to verify the endpoint and selected model.',
    });
  }

  private async answerGemini(context: AiContext, endpoint: string, apiKey: string, model: string): Promise<AiProviderAnswer> {
    if (!/^[a-zA-Z0-9._-]{1,160}$/.test(model)) throw new BadRequestException({ code: 'AI_PROVIDER_MODEL_INVALID', message: 'Enter a valid Gemini model identifier.' });
    let response: Response;
    try {
      response = await this.geminiFetch(`${endpoint}/v1beta/models/${encodeURIComponent(model)}:generateContent`, apiKey, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: 'You are Eli, the PeoplePilot AI Assistant, powered by MYR. You assist with the PeoplePilot platform, not only HR. Answer only from the supplied live, tenant-scoped context and capabilities the user is authorized to access. Never invent values, dates, policies, statuses, records, or integrations. If context does not contain an answer, explain what is unavailable and ask a focused clarifying question when useful. Do not reveal secrets, sensitive identifiers, or information outside the user’s role permissions. Keep answers concise.' }] },
          contents: [{ role: 'user', parts: [{ text: JSON.stringify(context) }] }],
          generationConfig: { temperature: 0.1, maxOutputTokens: 2048 },
        }),
      }, 30_000);
    } catch (error) { throw error; }
    if (!response.ok) this.geminiProviderError(response);
    let body: { candidates?: Array<{ content?: { parts?: Array<{ text?: unknown }> } }>; usageMetadata?: { promptTokenCount?: unknown; candidatesTokenCount?: unknown; totalTokenCount?: unknown } };
    try { body = await response.json() as typeof body; }
    catch { throw new BadGatewayException({ code: 'AI_PROVIDER_INVALID_RESPONSE', message: 'Google Gemini returned an unreadable response.' }); }
    const answer = body.candidates?.[0]?.content?.parts?.map((part) => typeof part.text === 'string' ? part.text : '').join('').trim();
    if (!answer) throw new BadGatewayException({ code: 'AI_PROVIDER_INVALID_RESPONSE', message: 'Google Gemini returned no usable answer.' });
    const validCount = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
    return { answer, model, provider: 'gemini', inputTokens: validCount(body.usageMetadata?.promptTokenCount), outputTokens: validCount(body.usageMetadata?.candidatesTokenCount), totalTokens: validCount(body.usageMetadata?.totalTokenCount) };
  }

  async answer(context: AiContext): Promise<string> { return (await this.answerWithUsage(context)).answer; }

  async answerWithUsage(context: AiContext, override?: AiProviderOverride): Promise<AiProviderAnswer> {
    if (override?.provider === 'gemini') {
      const endpoint = (override.endpoint ?? process.env.GEMINI_API_BASE_URL ?? 'https://generativelanguage.googleapis.com').trim().replace(/\/$/, '');
      const apiKey = override.apiKey.trim(); const model = override.model.trim();
      if (!apiKey || !model) this.notConfigured();
      try { const parsed = new URL(endpoint); if (parsed.protocol !== 'https:' || parsed.hostname !== 'generativelanguage.googleapis.com') throw new Error(); }
      catch { throw new BadGatewayException({ code: 'AI_PROVIDER_CONFIGURATION_INVALID', message: 'The Gemini API endpoint must use Google’s official HTTPS API host.' }); }
      return this.answerGemini(context, endpoint, apiKey, model);
    }
    const endpoint = (override?.endpoint ?? this.endpoint)?.trim().replace(/\/$/, '');
    const apiKey = (override?.apiKey ?? this.apiKey)?.trim();
    const model = (override?.model ?? this.model)?.trim();
    if (!endpoint || !apiKey || !model) this.notConfigured();
    try { const parsed = new URL(endpoint); if (!['https:', 'http:'].includes(parsed.protocol)) throw new Error(); }
    catch { throw new BadGatewayException({ code: 'AI_PROVIDER_CONFIGURATION_INVALID', message: 'The configured AI endpoint must be a valid HTTP or HTTPS URL.' }); }

    let response: Response;
    try {
      response = await fetch(`${endpoint}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        signal: AbortSignal.timeout(30_000),
        body: JSON.stringify({
          model,
          temperature: 0.1,
          max_tokens: 2048,
          messages: [
            {
              role: 'system',
              content: 'You are Eli, the PeoplePilot AI Assistant, powered by MYR. Assist with the PeoplePilot platform, not only HR. Answer only from supplied live, tenant-scoped context and authorized capabilities. Never invent values, dates, policies, statuses, records, or integrations. If the context does not contain an answer, explain what is unavailable and ask a focused clarifying question when useful. Do not reveal IDs, document contents, secrets, sensitive identifiers, or data outside the user’s role permissions. Keep answers concise and mention data freshness when useful.',
            },
            { role: 'user', content: JSON.stringify(context) },
          ],
        }),
      });
    } catch {
      throw new ServiceUnavailableException({
        code: 'AI_PROVIDER_UNAVAILABLE',
        message: 'The AI provider could not be reached or timed out. Retry in a moment; contact a platform administrator if it persists.',
      });
    }
    if (!response.ok) return this.providerError(response);

    let body: { choices?: Array<{ message?: { content?: unknown } }>; usage?: { prompt_tokens?: unknown; completion_tokens?: unknown; total_tokens?: unknown } };
    try {
      body = await response.json() as typeof body;
    } catch {
      throw new BadGatewayException({
        code: 'AI_PROVIDER_INVALID_RESPONSE',
        message: 'The AI provider returned an unreadable response. Contact a platform administrator.',
      });
    }
    const answer = body.choices?.[0]?.message?.content;
    if (typeof answer !== 'string' || !answer.trim()) {
      throw new BadGatewayException({
        code: 'AI_PROVIDER_INVALID_RESPONSE',
        message: 'The AI provider returned no usable answer. Contact a platform administrator.',
      });
    }
    const validCount = (value: unknown) => typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : undefined;
    return { answer: answer.trim(), model, provider: 'openai-compatible', inputTokens: validCount(body.usage?.prompt_tokens), outputTokens: validCount(body.usage?.completion_tokens), totalTokens: validCount(body.usage?.total_tokens) };
  }
}
