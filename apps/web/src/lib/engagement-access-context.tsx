'use client';

import { createContext, useContext } from 'react';
import type { AuthUser } from '@/lib/auth';

export type EngagementAccessState = 'checking' | 'allowed' | 'denied';

export type EngagementAccessContextValue = {
  state: EngagementAccessState;
  user: AuthUser | null;
  subscriptionStatus: string | null;
  error: string;
};

const EngagementAccessContext = createContext<EngagementAccessContextValue>({
  state: 'denied',
  user: null,
  subscriptionStatus: null,
  error: '',
});

export const EngagementAccessProvider = EngagementAccessContext.Provider;

export function useEngagementAccess() {
  return useContext(EngagementAccessContext);
}
