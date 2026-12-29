import { Body, Controller, Delete, ForbiddenException, Get, Header, Param, ParseUUIDPipe, Patch, Post, Query, Req, StreamableFile, UploadedFile } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { UseInterceptors } from '@nestjs/common';
import { AuthenticatedRequest } from '../auth/auth.types';
import { JwtPayload } from '../auth/crypto';
import { UploadedFile as UploadedBinaryFile } from '../common/uploaded-file';
import { HolidayDto, HolidayQueryDto } from './holiday.dto';
import { HolidaysService } from './holidays.service';

@Controller('holidays')
export class HolidaysController {
  constructor(private readonly service: HolidaysService) {}

  private user(req: AuthenticatedRequest): JwtPayload {
    if (!req.user?.sub || !req.user.orgId) throw new ForbiddenException('Organization access is required');
    return req.user as JwtPayload;
  }

  private requireView(user: JwtPayload) {
    if (user.role !== 'org_admin' && !user.permissions.some((key) => ['leave.view', 'leave.manage.types', 'leave.manage'].includes(key))) throw new ForbiddenException('Leave viewing permission is required');
  }

  private requireManage(user: JwtPayload) {
    if (user.role !== 'org_admin' && !user.permissions.some((key) => ['leave.manage.types', 'leave.manage'].includes(key))) throw new ForbiddenException('Holiday management permission is required');
  }

  @Get()
  list(@Req() req: AuthenticatedRequest, @Query() query: HolidayQueryDto) {
    const user = this.user(req); this.requireView(user); return this.service.list(user, query);
  }

  @Get('template')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="holidays-template.csv"')
  template(@Req() req: AuthenticatedRequest) {
    const user = this.user(req); this.requireManage(user); return new StreamableFile(this.service.template());
  }

  @Post('import/preview')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 2 * 1024 * 1024, files: 1 } }))
  previewImport(@Req() req: AuthenticatedRequest, @UploadedFile() file?: UploadedBinaryFile) {
    const user = this.user(req); this.requireManage(user); return this.service.previewImport(user, file);
  }

  @Post('import')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 2 * 1024 * 1024, files: 1 } }))
  importCsv(@Req() req: AuthenticatedRequest, @UploadedFile() file?: UploadedBinaryFile) {
    const user = this.user(req); this.requireManage(user); return this.service.importCsv(user, file);
  }

  @Post()
  create(@Req() req: AuthenticatedRequest, @Body() dto: HolidayDto) {
    const user = this.user(req); this.requireManage(user); return this.service.create(user, dto);
  }

  @Patch(':id')
  update(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() dto: HolidayDto) {
    const user = this.user(req); this.requireManage(user); return this.service.update(user, id, dto);
  }

  @Delete(':id')
  remove(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) {
    const user = this.user(req); this.requireManage(user); return this.service.remove(user, id);
  }
}
