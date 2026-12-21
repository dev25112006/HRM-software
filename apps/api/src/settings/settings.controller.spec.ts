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
