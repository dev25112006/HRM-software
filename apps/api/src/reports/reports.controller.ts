import { BadRequestException, Controller, Get, HttpCode, HttpStatus, Post, Query, Req, Res, StreamableFile, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { AuthenticatedRequest } from '../auth/auth.types';
import { Permissions } from '../auth/decorators/permissions.decorator';
import { JwtPayload } from '../auth/crypto';
import { UploadedFile as UploadedBinaryFile } from '../common/uploaded-file';
import { EmployeesService } from '../employees/employees.service';
import { EMPLOYEE_CSV_HEADERS } from '../employees/csv-import';
import { renderCsv, renderXlsx } from '../common/tabular-files';
import { PlatformGuard } from '../platform/platform.guard';
import { PlatformPermissions } from '../platform/platform.decorator';
import { ReportQueryDto } from './reports.dto';
import { ReportsService } from './reports.service';
import { ReportTimingInterceptor } from './report-timing.interceptor';

@Controller('reports')
@UseInterceptors(ReportTimingInterceptor)
export class ReportsController {
  constructor(private readonly reports: ReportsService, private readonly employees: EmployeesService) {}

  @Get('filter-options') filterOptions(@Req() req: AuthenticatedRequest, @Query() query: ReportQueryDto) { return this.reports.filterOptions(req.user as JwtPayload, query); }
  @Get('basic-overview') basicOverview(@Req() req: AuthenticatedRequest, @Query() query: ReportQueryDto) { return this.reports.basicOverview(req.user as JwtPayload, query); }
  @Get('overview') overview(@Req() req: AuthenticatedRequest, @Query() query: ReportQueryDto) { return this.reports.overview(req.user as JwtPayload, query); }
  @Get('personal') personal(@Req() req: AuthenticatedRequest, @Query() query: ReportQueryDto) { return this.reports.personal(req.user as JwtPayload, query); }
  @Get('workforce') workforce(@Req() req: AuthenticatedRequest, @Query() query: ReportQueryDto) { return this.reports.workforce(req.user as JwtPayload, query); }
  @Get('attendance') attendance(@Req() req: AuthenticatedRequest, @Query() query: ReportQueryDto) { return this.reports.attendance(req.user as JwtPayload, query); }
  @Get('leave') leave(@Req() req: AuthenticatedRequest, @Query() query: ReportQueryDto) { return this.reports.leave(req.user as JwtPayload, query); }
  @Get('payroll') payroll(@Req() req: AuthenticatedRequest, @Query() query: ReportQueryDto) { return this.reports.payroll(req.user as JwtPayload, query); }
  @Get('recruitment') recruitment(@Req() req: AuthenticatedRequest, @Query() query: ReportQueryDto) { return this.reports.recruitment(req.user as JwtPayload, query); }
  @Get('documents') documents(@Req() req: AuthenticatedRequest, @Query() query: ReportQueryDto) { return this.reports.documents(req.user as JwtPayload, query); }
  @Get('vendors') vendors(@Req() req: AuthenticatedRequest, @Query() query: ReportQueryDto) { return this.reports.vendors(req.user as JwtPayload, query); }
  @Get('projects') projects(@Req() req: AuthenticatedRequest, @Query() query: ReportQueryDto) { return this.reports.projects(req.user as JwtPayload, query); }
  @Get('assets') assets(@Req() req: AuthenticatedRequest, @Query() query: ReportQueryDto) { return this.reports.assets(req.user as JwtPayload, query); }
  @Get('helpdesk') helpdesk(@Req() req: AuthenticatedRequest, @Query() query: ReportQueryDto) { return this.reports.helpdesk(req.user as JwtPayload, query); }
  @Get('training') training(@Req() req: AuthenticatedRequest, @Query() query: ReportQueryDto) { return this.reports.training(req.user as JwtPayload, query); }
  @Get('onboarding') onboarding(@Req() req: AuthenticatedRequest, @Query() query: ReportQueryDto) { return this.reports.onboarding(req.user as JwtPayload, query); }
  @Get('offboarding') offboarding(@Req() req: AuthenticatedRequest, @Query() query: ReportQueryDto) { return this.reports.offboarding(req.user as JwtPayload, query); }
  @Get('engagement') engagement(@Req() req: AuthenticatedRequest, @Query() query: ReportQueryDto) { return this.reports.engagement(req.user as JwtPayload, query); }

  @Get('platform') @UseGuards(PlatformGuard) @PlatformPermissions('platform.tenants.view')
  platform(@Req() req: AuthenticatedRequest, @Query() query: ReportQueryDto) { return this.reports.platform(req.user as JwtPayload, query); }

  @Get('export') async exportReport(@Req() req: AuthenticatedRequest, @Query() query: ReportQueryDto, @Res({ passthrough: true }) res: Response) {
    const result = await this.reports.exportReport(req.user as JwtPayload, query.section ?? 'overview', query, query.format ?? 'csv');
    res.setHeader('Content-Type', result.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${result.filename}"`);
    return result.body instanceof Buffer ? new StreamableFile(result.body) : result.body;
  }

  @Get('import/employees/template') @Permissions('employees.create')
  employeeTemplate(@Query('format') format: string, @Res({ passthrough: true }) res: Response) {
    if (format && format !== 'csv' && format !== 'xlsx') throw new BadRequestException('Template format must be csv or xlsx');
    const table = { headers: EMPLOYEE_CSV_HEADERS, rows: [] as string[][] };
    const isXlsx = format === 'xlsx';
    res.setHeader('Content-Type', isXlsx ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="employee-import-template.${isXlsx ? 'xlsx' : 'csv'}"`);
    return isXlsx ? renderXlsx(table, 'Employees') : renderCsv(table);
  }

  @Post('import/employees/preview') @Permissions('employees.create')
  @HttpCode(HttpStatus.OK)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 5 * 1024 * 1024, files: 1 } }))
  previewEmployeeImport(@Req() req: AuthenticatedRequest, @UploadedFile() file?: UploadedBinaryFile) {
    return this.employees.previewImport(req.user as JwtPayload, file);
  }

  @Post('import/employees/execute') @Permissions('employees.create')
  @HttpCode(HttpStatus.OK)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 5 * 1024 * 1024, files: 1 } }))
  executeEmployeeImport(@Req() req: AuthenticatedRequest, @UploadedFile() file?: UploadedBinaryFile) {
    return this.employees.importCsv(req.user as JwtPayload, file);
  }
}
