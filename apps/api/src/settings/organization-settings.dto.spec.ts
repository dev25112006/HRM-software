import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { OrganizationSettingsDto } from './organization-settings.dto';

describe('OrganizationSettingsDto', () => {
  const companyFields = {
    companyName: 'Acme', companyEmail: 'office@acme.example', companyPhone: '+1 555 123 4567',
    companyWebsite: 'https://acme.example', companyCity: 'Austin', companyState: 'Texas',
    companyCountry: 'United States', companyPostalCode: '78701', companyAddress: '1 Main Street', timezone: 'America/Chicago',
  };

  it('accepts all supported organization profile fields under strict whitelist validation', async () => {
    const dto = plainToInstance(OrganizationSettingsDto, companyFields);
    await expect(validate(dto, { whitelist: true, forbidNonWhitelisted: true })).resolves.toHaveLength(0);
  });

  it('rejects a client-supplied organizationId while keeping company fields whitelisted', async () => {
    const dto = plainToInstance(OrganizationSettingsDto, { ...companyFields, organizationId: 'tenant-from-client' });
    const errors = await validate(dto, { whitelist: true, forbidNonWhitelisted: true });
    expect(errors.map((error) => error.property)).toEqual(['organizationId']);
  });
});
