export type ActionBusyState = ReadonlySet<string>;

export function updateActionBusyState(
  current: ActionBusyState,
  actionKey: string,
  pending: boolean,
): Set<string> {
  const next = new Set(current);
  if (pending) next.add(actionKey);
  else next.delete(actionKey);
  return next;
}

export function isActionBusy(state: ActionBusyState, actionKey: string): boolean {
  return state.has(actionKey);
}
