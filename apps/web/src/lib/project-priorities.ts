export const PROJECT_PRIORITIES = ['LOW', 'MEDIUM', 'HIGH', 'URGENT', 'CRITICAL'] as const;

export function projectPriorityLabel(priority: string): string {
  if (priority === 'URGENT') return 'Urgent';
  if (priority === 'CRITICAL') return 'Critical';
  return priority;
}
