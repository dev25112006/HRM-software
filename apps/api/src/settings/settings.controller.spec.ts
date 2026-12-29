import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { SettingsController } from './settings.controller';

describe('personal profile photo route', () => {
  it('registers POST /settings/personal/photo and uses the authenticated user identity', async () => {
    const service = { uploadOwnProfilePhoto: jest.fn().mockResolvedValue({ profilePhoto: 'profile-photo:image/png:key.enc' }) };
    const handler = SettingsController.prototype.uploadOwnProfilePhoto;
    expect(Reflect.getMetadata(PATH_METADATA, SettingsController)).toBe('settings');
    expect(Reflect.getMetadata(PATH_METADATA, handler)).toBe('personal/photo');
    expect(Reflect.getMetadata(METHOD_METADATA, handler)).toBe(RequestMethod.POST);

    const controller = new SettingsController(service as never);
    const file = { originalname: 'photo.png', mimetype: 'image/png', buffer: Buffer.from('image') };
    await expect(controller.uploadOwnProfilePhoto({ user: { sub: 'signed-in-user', orgId: 'org-a' }, body: { userId: 'attacker-selected-user' } } as never, file as never)).resolves.toEqual({ profilePhoto: 'profile-photo:image/png:key.enc' });
    expect(service.uploadOwnProfilePhoto).toHaveBeenCalledWith('signed-in-user', 'org-a', file);
  });
});

describe('department archive route', () => {
  it('is tenant scoped and requires employee update permission', async () => {
    const handler = SettingsController.prototype.archiveDepartment;
    expect(Reflect.getMetadata(PATH_METADATA, handler)).toBe('departments/:id/archive');
    expect(Reflect.getMetadata(METHOD_METADATA, handler)).toBe(RequestMethod.PATCH);
    expect(Reflect.getMetadata('permissions', handler)).toContain('employees.update');

    const service = { deleteDepartment: jest.fn().mockResolvedValue({ id: 'dept-a', archived: true, changed: true }) };
    const controller = new SettingsController(service as never);
    await expect(controller.archiveDepartment({ user: { sub: 'admin-a', orgId: 'org-a' } } as never, 'dept-a')).resolves.toEqual({ id: 'dept-a', archived: true, changed: true });
    expect(service.deleteDepartment).toHaveBeenCalledWith('org-a', 'admin-a', 'dept-a');
  });

  it('makes archive cleanup a tenant-scoped dry-run preview with HR/Admin update authorization', async () => {
    const handler = SettingsController.prototype.previewDepartmentArchive;
    expect(Reflect.getMetadata(PATH_METADATA, handler)).toBe('departments/:id/archive-preview');
    expect(Reflect.getMetadata(METHOD_METADATA, handler)).toBe(RequestMethod.GET);
    expect(Reflect.getMetadata('permissions', handler)).toContain('employees.update');
    const service = { previewDepartmentArchive: jest.fn().mockResolvedValue({ dryRun: true, action: 'ARCHIVE_ONLY', deletesRecords: false }) };
    const controller = new SettingsController(service as never);
    await expect(controller.previewDepartmentArchive({ user: { sub: 'hr-a', orgId: 'org-a' } } as never, 'explicit-department-id')).resolves.toMatchObject({ dryRun: true, action: 'ARCHIVE_ONLY', deletesRecords: false });
    expect(service.previewDepartmentArchive).toHaveBeenCalledWith('org-a', 'hr-a', 'explicit-department-id');
  });
});
