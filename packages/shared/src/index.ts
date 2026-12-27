// Shared contracts and utilities for HRM apps.
// Keep this package free of framework-specific code.

export interface HealthResponse {
  status: 'ok' | 'error';
  service: string;
  timestamp: string;
  version: string;
}

export const APP_NAME = 'HRM Software';
export const API_VERSION = 'v1';

export { calculateEmployeeSubscriptionTotalMinor, getBillableEmployeeQuantity, MIN_BILLABLE_EMPLOYEES } from './subscription-pricing.js';
export type { SubscriptionBillingInterval } from './subscription-pricing.js';
