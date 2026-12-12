import { Injectable, NotFoundException } from '@nestjs/common';
import { DocumentStorage } from './document-storage';
import { PrismaService } from '../prisma/prisma.service';

export type OrganizationBranding = {
  organizationId: string;
  name: string;
  addressLines: string[];
  email?: string;
  phone?: string;
  website?: string;
  logo?: Buffer;
};

function settingsObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function optionalText(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const clean = value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  return clean || undefined;
}

@Injectable()
export class OrganizationBrandingService {
  constructor(private readonly prisma: PrismaService, private readonly storage: DocumentStorage) {}

  async resolve(organizationId: string): Promise<OrganizationBranding> {
    const organization = await this.prisma.organization.findFirst({
      where: { id: organizationId, deletedAt: null },
      select: { id: true, name: true, email: true, settings: true },
    });
    if (!organization) throw new NotFoundException('Organization branding could not be resolved');

    const settings = settingsObject(organization.settings);
    const city = optionalText(settings.companyCity);
    const state = optionalText(settings.companyState);
    const country = optionalText(settings.companyCountry);
    const postalCode = optionalText(settings.companyPostalCode);
    const region = [city, state].filter(Boolean).join(', ');
    const locality = [region || undefined, country, postalCode].filter(Boolean).join(' ');
    const addressLines = [optionalText(settings.companyAddress), locality].filter((value): value is string => Boolean(value));
    const branding: OrganizationBranding = {
      organizationId: organization.id,
      name: optionalText(settings.companyName) ?? optionalText(organization.name) ?? '',
      addressLines,
      email: optionalText(organization.email) ?? optionalText(settings.companyEmail),
      phone: optionalText(settings.companyPhone),
      website: optionalText(settings.companyWebsite),
    };

    const logoRef = optionalText(settings.companyLogoRef);
    const match = logoRef && /^company-logo:image\/(?:png|jpeg):([0-9a-f-]{36}\.enc)$/i.exec(logoRef);
    if (match) {
      try { branding.logo = await this.storage.read(match[1]!); }
      catch { /* A missing or unreadable optional logo falls back to the organization name. */ }
    }
    return branding;
  }
}
