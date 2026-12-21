import { Controller, Get, Query, Req, UseGuards } from '@nestjs/common';
import type { AuthenticatedRequest } from '../auth/auth.types';
import { GlobalSearchService } from './global-search.service';
import { GlobalSearchQueryDto } from './global-search.dto';
import { PlatformGuard } from '../platform/platform.guard';
import { PlatformPermissions } from '../platform/platform.decorator';

@Controller('global-search')
export class GlobalSearchController {
  constructor(private readonly search: GlobalSearchService) {}
  @Get() searchRecords(@Req() request: AuthenticatedRequest, @Query() query: GlobalSearchQueryDto) {
    return this.search.search(request.user!, query);
  }

  @Get('platform')
  @UseGuards(PlatformGuard)
  @PlatformPermissions('platform.tenants.view')
  searchPlatformRecords(@Req() request: AuthenticatedRequest, @Query() query: GlobalSearchQueryDto) {
    return this.search.searchPlatform(request.user!, query);
  }
}
