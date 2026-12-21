import { NotFoundException } from '@nestjs/common';
import { DocumentStorage } from './document-storage';
import { OrganizationBrandingService } from './organization-branding.service';
import { PrismaService } from '../prisma/prisma.service';

describe('OrganizationBrandingService', () => {
  it('loads only the requested organization profile and private logo', async () => {
    const logo = Buffer.from('private-logo');
    const prisma = { organization: { findFirst: jest.fn().mockResolvedValue({
      id: 'org-a', name: 'Acme Legal Name', email: 'saved@example.test', settings: {
        companyName: 'Acme', companyAddress: '10 Main Road', companyCity: 'Pune', companyState: 'MH', companyCountry: 'India', companyPostalCode: '411001',
        companyPhone: '+91 1234567890', companyWebsite: 'https://acme.example', companyLogoRef: 'company-logo:image/png:123e4567-e89b-12d3-a456-426614174000.enc',
      },
    }) } };
    const storage = { read: jest.fn().mockResolvedValue(logo) };
    const result = await new OrganizationBrandingService(prisma as unknown as PrismaService, storage as unknown as DocumentStorage).resolve('org-a');

    expect(prisma.organization.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'org-a', deletedAt: null } }));
    expect(storage.read).toHaveBeenCalledWith('123e4567-e89b-12d3-a456-426614174000.enc');
    expect(result).toEqual({ organizationId: 'org-a', name: 'Acme', addressLines: ['10 Main Road', 'Pune, MH India 411001'], email: 'saved@example.test', phone: '+91 1234567890', website: 'https://acme.example', logo });
  });

  it('omits missing optional details and an unreadable logo', async () => {
    const prisma = { organization: { findFirst: jest.fn().mockResolvedValue({ id: 'org-b', name: 'Beta', email: null, settings: { companyLogoRef: 'company-logo:image/png:123e4567-e89b-12d3-a456-426614174000.enc' } }) } };
    const storage = { read: jest.fn().mockRejectedValue(new Error('private storage unavailable')) };
    const result = await new OrganizationBrandingService(prisma as unknown as PrismaService, storage as unknown as DocumentStorage).resolve('org-b');
    expect(result).toEqual({ organizationId: 'org-b', name: 'Beta', addressLines: [], email: undefined, phone: undefined, website: undefined });
  });

  it('does not fall back to another organization when the requested organization is missing', async () => {
    const prisma = { organization: { findFirst: jest.fn().mockResolvedValue(null) } };
    const storage = { read: jest.fn() };
    await expect(new OrganizationBrandingService(prisma as unknown as PrismaService, storage as unknown as DocumentStorage).resolve('org-a')).rejects.toBeInstanceOf(NotFoundException);
    expect(storage.read).not.toHaveBeenCalled();
  });
});
