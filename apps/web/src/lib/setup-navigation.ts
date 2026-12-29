export function selectSetupStep<T extends { currentStep: number }>(state: T, step: number): T {
  if (!Number.isInteger(step) || step < 1) return state;
  return { ...state, currentStep: step };
}
