export interface PayrollPreviewState<T> {
  status: 'idle' | 'loading' | 'success' | 'error';
  key?: string;
  data?: T;
  error?: string;
}

export type PayrollPreviewAction<T> =
  | { type: 'start'; key: string }
  | { type: 'success'; key: string; data: T }
  | { type: 'failure'; key: string; message: string }
  | { type: 'reset' };

export const initialPayrollPreviewState: PayrollPreviewState<never> = { status: 'idle' };

export function payrollPreviewReducer<T>(state: PayrollPreviewState<T>, action: PayrollPreviewAction<T>): PayrollPreviewState<T> {
  if (action.type === 'reset') return { status: 'idle' };
  if (action.type === 'start') return { status: 'loading', key: action.key };
  if (state.status !== 'loading' || state.key !== action.key) return state;
  if (action.type === 'success') return { status: 'success', key: action.key, data: action.data };
  return { status: 'error', key: action.key, error: action.message };
}
