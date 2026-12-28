import { organizationPreferences } from './organization-preferences';

describe('organization preferences', () => {
  it('defaults Indian organizations to INR, IST and Indian English', () => {
    expect(organizationPreferences({ companyCountry: 'India' })).toEqual({
      currency: 'INR', timeZone: 'Asia/Kolkata', locale: 'en-IN',
    });
    expect(organizationPreferences({ companyCountry: 'India', locale: 'en' }).locale).toBe('en-IN');
    expect(organizationPreferences({ companyCountry: 'Bharat' }).timeZone).toBe('Asia/Kolkata');
  });

  it('keeps non-Indian defaults and honors each explicit organization override', () => {
    expect(organizationPreferences({ companyCountry: 'United States' })).toEqual({
      currency: 'USD', timeZone: 'UTC', locale: 'en-US',
    });
    expect(organizationPreferences({ companyCountry: 'India', currency: 'EUR', timezone: 'Asia/Dubai', locale: 'en-GB' })).toEqual({
      currency: 'EUR', timeZone: 'Asia/Dubai', locale: 'en-GB',
    });
  });
});
