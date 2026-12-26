export type PayrollResourceLoad<T> =
  | { ok: true; value: T }
  | { ok: false; error: string };

export async function loadPayrollResource<T>(
  request: Promise<T>,
  fallbackMessage: string,
): Promise<PayrollResourceLoad<T>> {
  try {
    return { ok: true, value: await request };
  } catch (cause) {
    return {
      ok: false,
      error: cause instanceof Error ? cause.message : fallbackMessage,
    };
  }
}

export function canCalculatePayroll(input: {
  requiredDataLoaded: boolean;
  preview: {
    summary: {
      selectedEmployees: number;
      readyEmployees: number;
      blockedEmployees: number;
    };
  } | null;
}): boolean {
  const { preview } = input;
  return input.requiredDataLoaded
    && preview !== null
    && preview.summary.selectedEmployees > 0
    && preview.summary.readyEmployees === preview.summary.selectedEmployees
    && preview.summary.blockedEmployees === 0;
}

export function shouldShowPayrollInitialLoading(
  loading: boolean,
  accessMode: 'loading' | 'manager' | 'employee' | 'denied',
): boolean {
  return loading && accessMode === 'loading';
}
