import { MockPayrollBankAdapter, PayrollBankAdapterRegistry, type BankPaymentInstruction } from './bank-adapter';

describe('payroll bank adapter registry and test adapter', () => {
  it('does not invent or register a production provider format', () => {
    const registry = new PayrollBankAdapterRegistry();
    expect(registry.list()).toEqual([]);
    expect(registry.get('unknown-bank', 'csv-v1')).toBeNull();
  });

  it('validates mock configuration and bank details before rendering', async () => {
    const adapter = new MockPayrollBankAdapter();
    expect(adapter.validateConfiguration({ providerId: 'mock', formatId: 'test-json-v1', currency: 'INR', fieldMappings: {} })).toEqual([]);
    const missing = { employeeProfileId: 'employee-1', amount: '0', currency: 'INR', accountNumber: null, bankName: null, bankCode: null, reference: 'ref-1' } satisfies BankPaymentInstruction;
    expect(adapter.validatePayment(missing).map((issue) => issue.field)).toEqual(['accountNumber', 'bankName', 'amount']);
    const valid = { ...missing, amount: '1250.50', accountNumber: 'acct-test', bankName: 'Test Bank' };
    expect(adapter.validatePayment(valid)).toEqual([]);
    const rendered = await adapter.renderExport([valid]);
    expect(rendered.extension).toBe('json');
    expect(new TextDecoder().decode(rendered.content)).toContain('test-json-v1');
    const submitted = await adapter.submit([valid], 'idempotent-test-key');
    expect(submitted).toEqual({ providerReference: 'mock-idempotent-test-key', status: 'PENDING' });
    await expect(adapter.getStatus(submitted.providerReference)).resolves.toEqual({ status: 'PAID' });
    await expect(adapter.reconcile(submitted.providerReference)).resolves.toEqual({ reconciled: true, reference: submitted.providerReference });
  });

  it('rejects duplicate adapter registration', () => {
    const registry = new PayrollBankAdapterRegistry();
    registry.register(new MockPayrollBankAdapter());
    expect(() => registry.register(new MockPayrollBankAdapter())).toThrow('already registered');
    expect(registry.get('mock', 'test-json-v1')).not.toBeNull();
  });
});
