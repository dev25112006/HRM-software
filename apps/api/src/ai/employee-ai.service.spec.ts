import { ForbiddenException, ServiceUnavailableException } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { JwtPayload } from "../auth/crypto";
import { EmployeeAiService } from "./employee-ai.service";

describe("EmployeeAiService", () => {
  const provider = {
    answer: jest.fn().mockResolvedValue("AI response"),
    answerWithUsage: jest.fn().mockResolvedValue({ answer: "AI response", model: "test-model" }),
    testConnection: jest.fn().mockResolvedValue({ success: true, provider: "gemini", model: "test-model", latencyMs: 10, message: "Verified." }),
  };
  const employeeProfile = {
    findFirst: jest.fn().mockResolvedValue({
      id: "employee-profile-id",
      employeeId: "EMP-001",
      employmentStatus: "ACTIVE",
      employmentType: "FULL_TIME",
      hireDate: new Date("2024-01-01T00:00:00.000Z"),
      user: { timeZone: "UTC" },
    }),
  };
  const tenantSubscription = { findUnique: jest.fn() };
  const organization = { findFirst: jest.fn().mockResolvedValue({ settings: {} }) };
  const executeRaw = jest.fn().mockResolvedValue(1);
  const prisma = {
    employeeProfile,
    tenantSubscription,
    organization,
    $executeRaw: executeRaw,
  } as unknown as PrismaService;
  const service = new EmployeeAiService(
    prisma,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    provider as never,
  );
  const makeUser = (role: string, permissions: string[]): JwtPayload => ({
    sub: "user-id",
    email: "user@example.test",
    orgId: "organization-id",
    role,
    permissions,
    iat: 0,
    exp: 0,
  });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("denies HR category data before reading it when the user lacks that permission", async () => {
    const user = makeUser("hr_manager", ["ai.chat"]);

    await expect(
      service.chat(user, { question: "Show attendance today" }),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(employeeProfile.findFirst).not.toHaveBeenCalled();
    expect(tenantSubscription.findUnique).not.toHaveBeenCalled();
    expect(provider.answerWithUsage).not.toHaveBeenCalled();
  });

  it("denies category data when it is excluded from the organization subscription", async () => {
    tenantSubscription.findUnique.mockResolvedValue({
      plan: { entitlements: { modules: ["employees", "ai-reporting"] } },
      entitlements: { modules: ["employees", "ai-reporting"] },
    });

    await expect(
      service.chat(makeUser("employee", ["ai.chat", "attendance.view"]), {
        question: "Show attendance today",
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(employeeProfile.findFirst).not.toHaveBeenCalled();
    expect(provider.answerWithUsage).not.toHaveBeenCalled();
  });

  it("requires an organization AI mode before sending the first request", async () => {
    await expect(service.chat(makeUser("employee", ["ai.chat"]), { question: "Hello" })).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(provider.answerWithUsage).not.toHaveBeenCalled();
    expect(executeRaw).not.toHaveBeenCalled();
  });

  it('encrypts organization AI credentials and never returns the key in settings responses', async () => {
    const previousKey = process.env.FILE_STORAGE_ENCRYPTION_KEY; process.env.FILE_STORAGE_ENCRYPTION_KEY = 'b'.repeat(64);
    let saved: Record<string, unknown> = {};
    const org = { findFirst: jest.fn(async () => ({ settings: saved })), update: jest.fn(async ({ data }: any) => { saved = data.settings; }), };
    const audit = { create: jest.fn() };
    const aiPrisma = { organization: org, auditLog: audit, tenantSubscription: { findUnique: jest.fn().mockResolvedValue(null) }, $queryRaw: jest.fn().mockResolvedValue([]), $transaction: jest.fn(async (callback: any) => callback({ organization: org, auditLog: audit })) } as unknown as PrismaService;
    const aiService = new EmployeeAiService(aiPrisma, {} as never, {} as never, {} as never, {} as never, provider as never);
    try {
      const secret = 'sk-private-test-key-123456789';
      await aiService.saveAiSettings(makeUser('org_admin', ['ai.chat']), { provider: 'openai-compatible', endpoint: 'https://provider.example/v1', apiKey: secret, model: 'model-v1' });
      expect(JSON.stringify(saved)).not.toContain(secret);
      const response = await aiService.aiSettings(makeUser('org_admin', ['ai.chat']));
      expect(response.configured).toBe(true);
      expect(response.apiKeyConfigured).toBe(true);
      expect(JSON.stringify(response)).not.toContain(secret);
      expect(audit.create).toHaveBeenCalled();
    } finally { if (previousKey === undefined) delete process.env.FILE_STORAGE_ENCRYPTION_KEY; else process.env.FILE_STORAGE_ENCRYPTION_KEY = previousKey; }
  });

  it('keeps the saved encrypted key when settings are updated without a replacement key', async () => {
    const previousKey = process.env.FILE_STORAGE_ENCRYPTION_KEY; process.env.FILE_STORAGE_ENCRYPTION_KEY = 'c'.repeat(64);
    let saved: Record<string, unknown> = {};
    const org = { findFirst: jest.fn(async () => ({ settings: saved })), update: jest.fn(async ({ data }: { data: { settings: Record<string, unknown> } }) => { saved = data.settings; }) };
    const audit = { create: jest.fn() };
    const aiPrisma = { organization: org, auditLog: audit, tenantSubscription: { findUnique: jest.fn().mockResolvedValue(null) }, $queryRaw: jest.fn().mockResolvedValue([]), $transaction: jest.fn(async (callback: (tx: { organization: typeof org; auditLog: typeof audit }) => Promise<unknown>) => callback({ organization: org, auditLog: audit })) } as unknown as PrismaService;
    const aiService = new EmployeeAiService(aiPrisma, {} as never, {} as never, {} as never, {} as never, provider as never);
    try {
      await aiService.saveAiSettings(makeUser('org_admin', ['ai.chat']), { provider: 'gemini', apiKey: 'gemini-private-key-123456', model: 'gemini-2.0-flash' });
      const encryptedKey = (saved.aiConfiguration as Record<string, unknown>).encryptedApiKey;
      await aiService.saveAiSettings(makeUser('org_admin', ['ai.chat']), { provider: 'gemini', model: 'gemini-3.8-pro' });
      expect((saved.aiConfiguration as Record<string, unknown>).encryptedApiKey).toBe(encryptedKey);
      expect((saved.aiConfiguration as Record<string, unknown>).model).toBe('gemini-3.8-pro');
    } finally { if (previousKey === undefined) delete process.env.FILE_STORAGE_ENCRYPTION_KEY; else process.env.FILE_STORAGE_ENCRYPTION_KEY = previousKey; }
  });

  it('requires a key when no key is saved for the selected provider', async () => {
    const org = { findFirst: jest.fn().mockResolvedValue({ settings: {} }) };
    const aiPrisma = { organization: org, tenantSubscription: { findUnique: jest.fn().mockResolvedValue(null) } } as unknown as PrismaService;
    const aiService = new EmployeeAiService(aiPrisma, {} as never, {} as never, {} as never, {} as never, provider as never);
    await expect(aiService.saveAiSettings(makeUser('org_admin', ['ai.chat']), { provider: 'gemini', model: 'gemini-2.0-flash' })).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'AI_PROVIDER_API_KEY_REQUIRED' }),
    });
  });

  it('releases a token reservation and records no billable usage when the provider request fails', async () => {
    const tokenProvider = { isConfigured: jest.fn().mockReturnValue(true), answerWithUsage: jest.fn().mockRejectedValue(new Error('provider unavailable')) };
    const tokenPrisma = {
      tenantSubscription: { findUnique: jest.fn().mockResolvedValue(null) },
      organization: { findFirst: jest.fn().mockResolvedValue({ settings: { aiConfiguration: { billingMode: 'PEOPLE_PILOT_TOKENS' } } }) },
      employeeProfile,
      $queryRaw: jest.fn(async (query: TemplateStringsArray) => query[0]?.includes('AiTokenWallet') ? [{ balance: 5000 }] : [{ tokens: 0 }]),
      $executeRaw: jest.fn().mockResolvedValue(1),
    } as unknown as PrismaService;
    const tokenService = new EmployeeAiService(tokenPrisma, {} as never, {} as never, {} as never, {} as never, tokenProvider as never);
    await expect(tokenService.chat(makeUser('employee', ['ai.chat']), { question: 'Hello' })).rejects.toThrow('provider unavailable');
    expect((tokenPrisma as any).$executeRaw).toHaveBeenCalledTimes(2); // reserve, then release
    expect((tokenPrisma as any).$executeRaw.mock.calls[0]?.[0][0]).toContain('reservedTokens" = "reservedTokens" +');
    expect((tokenPrisma as any).$executeRaw.mock.calls[1]?.[0][0]).toContain('GREATEST("reservedTokens" -');
  });

  it('deducts provider-reported usage once after a successful token-billed answer', async () => {
    const tokenProvider = { isConfigured: jest.fn().mockReturnValue(true), answerWithUsage: jest.fn().mockResolvedValue({ answer: 'There are 12 employees.', model: 'platform-model', provider: 'openai-compatible', inputTokens: 10, outputTokens: 5, totalTokens: 15 }) };
    const transaction = {
      $executeRaw: jest.fn().mockResolvedValue(1),
      $queryRaw: jest.fn().mockResolvedValue([{ balance: 4985 }]),
    };
    const tokenPrisma = {
      tenantSubscription: { findUnique: jest.fn().mockResolvedValue(null) },
      organization: { findFirst: jest.fn().mockResolvedValue({ settings: { aiConfiguration: { billingMode: 'PEOPLE_PILOT_TOKENS' } } }) },
      employeeProfile,
      $queryRaw: jest.fn(async (query: TemplateStringsArray) => query[0]?.includes('AiTokenWallet') ? [{ balance: 5000 }] : [{ tokens: 0 }]),
      $executeRaw: jest.fn().mockResolvedValue(1),
      $transaction: jest.fn((callback: (tx: typeof transaction) => unknown) => callback(transaction)),
    } as unknown as PrismaService;
    const tokenService = new EmployeeAiService(tokenPrisma, {} as never, {} as never, {} as never, {} as never, tokenProvider as never);
    const result = await tokenService.chat(makeUser('employee', ['ai.chat']), { question: 'Hello' });
    expect(result.answer).toBe('There are 12 employees.');
    expect((tokenPrisma as any).$executeRaw).toHaveBeenCalledTimes(2); // reserve and usage event
    expect(transaction.$executeRaw).toHaveBeenCalledTimes(2); // atomic balance debit and usage ledger
    expect(transaction.$executeRaw.mock.calls[0]?.[0][0]).toContain('"balance" = "balance" -');
    expect(transaction.$executeRaw.mock.calls[1]?.[0][0]).toContain('AiTokenTransaction');
  });
});
