export interface PayrollBankConfiguration {
  providerId: string;
  formatId: string;
  currency: string;
  fieldMappings: Record<string, string>;
  credentialReference?: string;
}

export interface BankPaymentInstruction {
  employeeProfileId: string;
  amount: string;
  currency: string;
  accountNumber: string | null;
  bankName: string | null;
  bankCode: string | null;
  reference: string;
}

export interface BankValidationIssue { employeeProfileId?: string; field: string; message: string; }

/** Provider-specific implementations own their official format and transport details. */
export interface PayrollBankAdapter {
  readonly providerId: string;
  readonly formatId: string;
  validateConfiguration(config: PayrollBankConfiguration): BankValidationIssue[];
  validatePayment(payment: BankPaymentInstruction): BankValidationIssue[];
  renderExport(payments: BankPaymentInstruction[], config: PayrollBankConfiguration): Promise<{ content: Uint8Array; contentType: string; extension: string }>;
  submit?(payments: BankPaymentInstruction[], idempotencyKey: string, config: PayrollBankConfiguration): Promise<{ providerReference: string; status: 'PENDING' | 'PROCESSING' | 'PAID' | 'FAILED'; failureReason?: string }>;
  getStatus?(providerReference: string): Promise<{ status: 'PENDING' | 'PROCESSING' | 'PAID' | 'FAILED'; failureReason?: string }>;
  reconcile?(providerReference: string): Promise<{ reconciled: boolean; reference?: string }>;
}

export class PayrollBankAdapterRegistry {
  private readonly adapters = new Map<string, PayrollBankAdapter>();
  register(adapter: PayrollBankAdapter) {
    const key = `${adapter.providerId}:${adapter.formatId}`;
    if (this.adapters.has(key)) throw new Error(`Payroll bank adapter already registered: ${key}`);
    this.adapters.set(key, adapter);
  }
  get(providerId: string, formatId: string) { return this.adapters.get(`${providerId}:${formatId}`) ?? null; }
  list() { return [...this.adapters.values()].map(({ providerId, formatId }) => ({ providerId, formatId })); }
}

/** Test-only adapter. It must never be registered in a production module. */
export class MockPayrollBankAdapter implements PayrollBankAdapter {
  readonly providerId = 'mock';
  readonly formatId = 'test-json-v1';
  validateConfiguration(config: PayrollBankConfiguration): BankValidationIssue[] {
    return config.currency === 'INR' ? [] : [{ field: 'currency', message: 'Mock adapter test configuration requires INR.' }];
  }
  validatePayment(payment: BankPaymentInstruction): BankValidationIssue[] {
    const issues: BankValidationIssue[] = [];
    if (!payment.accountNumber?.trim()) issues.push({ employeeProfileId: payment.employeeProfileId, field: 'accountNumber', message: 'Employee bank account number is missing.' });
    if (!payment.bankName?.trim()) issues.push({ employeeProfileId: payment.employeeProfileId, field: 'bankName', message: 'Employee bank name is missing.' });
    if (!/^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/.test(payment.amount) || Number(payment.amount) <= 0) issues.push({ employeeProfileId: payment.employeeProfileId, field: 'amount', message: 'Payment amount must be positive and use at most two decimal places.' });
    if (payment.currency !== 'INR') issues.push({ employeeProfileId: payment.employeeProfileId, field: 'currency', message: 'Payment currency does not match the test adapter.' });
    return issues;
  }
  async renderExport(payments: BankPaymentInstruction[]) {
    return { content: new TextEncoder().encode(JSON.stringify({ format: this.formatId, payments })), contentType: 'application/json', extension: 'json' };
  }
  async submit(payments: BankPaymentInstruction[], idempotencyKey: string) {
    const issues = payments.flatMap((payment) => this.validatePayment(payment));
    if (issues.length) throw new Error('Mock provider rejected invalid payment instructions');
    return { providerReference: `mock-${idempotencyKey}`, status: 'PENDING' as const };
  }
  async getStatus(providerReference: string) {
    return { status: providerReference.startsWith('mock-') ? 'PAID' as const : 'FAILED' as const, ...(providerReference.startsWith('mock-') ? {} : { failureReason: 'Unknown mock reference' }) };
  }
  async reconcile(providerReference: string) {
    return { reconciled: providerReference.startsWith('mock-'), reference: providerReference };
  }
}
