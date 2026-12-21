import { Global, Module } from '@nestjs/common';
import { CloudinaryStorageProvider } from '../documents/cloudinary-storage.provider';
import { R2StorageProvider } from '../documents/r2-storage.provider';

@Global()
@Module({ providers: [CloudinaryStorageProvider, R2StorageProvider], exports: [CloudinaryStorageProvider, R2StorageProvider] })
export class StorageModule {}
