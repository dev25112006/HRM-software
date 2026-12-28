export type OrganizationPreferences = { currency: string; timeZone: string; locale: string };

const INDIA_NAMES = new Set(['india', 'bharat', 'भारत']);

export function organizationPreferences(settings: Record<string, unknown>): OrganizationPreferences {
  const country = typeof settings.companyCountry === 'string' ? settings.companyCountry.trim().toLowerCase() : '';
  const india = INDIA_NAMES.has(country);
  return {
    currency: typeof settings.currency === 'string' && settings.currency.trim() ? settings.currency : india ? 'INR' : 'USD',
    timeZone: typeof settings.timezone === 'string' && settings.timezone.trim() ? settings.timezone : india ? 'Asia/Kolkata' : 'UTC',
    locale: typeof settings.locale === 'string' && settings.locale.trim() && !(india && settings.locale === 'en')
      ? settings.locale : india ? 'en-IN' : 'en-US',
  };
}
