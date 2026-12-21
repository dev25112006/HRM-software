import { Module } from '@nestjs/common';
import { GlobalSearchController } from './global-search.controller';
import { GlobalSearchService } from './global-search.service';
import { PlatformGuard } from '../platform/platform.guard';

@Module({ controllers: [GlobalSearchController], providers: [GlobalSearchService, PlatformGuard] })
export class GlobalSearchModule {}
