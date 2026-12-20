import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  Res,
  StreamableFile,
} from '@nestjs/common';
import type { Response } from 'express';
import { AuthenticatedRequest } from '../auth/auth.types';
import { JwtPayload } from '../auth/crypto';
import { Permissions } from '../auth/decorators/permissions.decorator';
import {
  AddSalaryStructureComponentDto,
  AssignSalaryStructureDto,
  CalculatePayrollDto,
  CreatePayrollPeriodDto,
  CreateSalaryComponentDto,
  CreateSalaryStructureDto,
  EndSalaryAssignmentDto,
  PayrollPeriodQueryDto,
  SalaryAssignmentQueryDto,
} from './dtos';
import { EmployeePayrollPrivateDetailsDto } from './dto/employee-payroll-private-details.dto';
import { PayrollService } from './payroll.service';

@Controller('payroll')
export class PayrollController {
  constructor(private readonly service: PayrollService) {}

  @Get('dashboard')
  @Permissions('payroll.view')
  dashboard(@Req() req: AuthenticatedRequest) {
    return this.service.dashboard(req.user as JwtPayload);
  }

  @Post('salary-structures')
  @Permissions('payroll.manage.salary')
  createSalaryStructure(@Req() req: AuthenticatedRequest, @Body() dto: CreateSalaryStructureDto) {
    return this.service.createSalaryStructure(req.user as JwtPayload, dto);
  }

  @Get('salary-structures')
  @Permissions('payroll.view')
  findSalaryStructures(@Req() req: AuthenticatedRequest) {
    return this.service.findSalaryStructures(req.user as JwtPayload);
  }

  @Post('salary-components')
  @Permissions('payroll.manage.salary')
  createSalaryComponent(@Req() req: AuthenticatedRequest, @Body() dto: CreateSalaryComponentDto) {
    return this.service.createSalaryComponent(req.user as JwtPayload, dto);
  }

  @Get('salary-components')
  @Permissions('payroll.view')
  findSalaryComponents(@Req() req: AuthenticatedRequest) {
    return this.service.findSalaryComponents(req.user as JwtPayload);
  }

  @Post('salary-structures/:id/components')
  @Permissions('payroll.manage.salary')
  addSalaryStructureComponent(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AddSalaryStructureComponentDto,
  ) {
    return this.service.addSalaryStructureComponent(req.user as JwtPayload, id, dto);
  }

  @Post('salary-assignments')
  @Permissions('payroll.manage.salary')
  assignSalaryStructure(@Req() req: AuthenticatedRequest, @Body() dto: AssignSalaryStructureDto) {
    return this.service.assignSalaryStructure(req.user as JwtPayload, dto);
  }

  @Post('salary-assignments/replace')
  @Permissions('payroll.manage.salary')
  replaceSalaryAssignment(@Req() req: AuthenticatedRequest, @Body() dto: AssignSalaryStructureDto) {
    return this.service.replaceSalaryAssignment(req.user as JwtPayload, dto);
  }

  @Patch('salary-assignments/:id/end-date')
  @Permissions('payroll.manage.salary')
  endSalaryAssignment(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: EndSalaryAssignmentDto,
  ) {
    return this.service.endSalaryAssignment(req.user as JwtPayload, id, dto.effectiveTo);
  }

  @Get('salary-assignments')
  @Permissions('payroll.view')
  findSalaryAssignments(
    @Req() req: AuthenticatedRequest,
    @Query() query: SalaryAssignmentQueryDto,
  ) {
    return this.service.findSalaryAssignments(req.user as JwtPayload, query.employeeProfileId);
  }

  @Get('employees/:id/private-details')
  @Permissions('payroll.view')
  findEmployeePayrollPrivateDetails(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.findEmployeePayrollPrivateDetails(req.user as JwtPayload, id);
  }

  @Get('employees/:id/profile')
  @Permissions('payroll.view')
  getEmployeePayrollProfile(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.getEmployeePayrollProfile(req.user as JwtPayload, id);
  }

  @Patch('employees/:id/private-details')
  @Permissions('payroll.manage.salary')
  updateEmployeePayrollPrivateDetails(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: EmployeePayrollPrivateDetailsDto,
  ) {
    return this.service.updateEmployeePayrollPrivateDetails(req.user as JwtPayload, id, dto);
  }

  @Post('periods')
  @Permissions('payroll.manage.periods')
  createPayrollPeriod(@Req() req: AuthenticatedRequest, @Body() dto: CreatePayrollPeriodDto) {
    return this.service.createPayrollPeriod(req.user as JwtPayload, dto);
  }

  @Get('periods')
  @Permissions('payroll.view')
  findPayrollPeriods(@Req() req: AuthenticatedRequest, @Query() query: PayrollPeriodQueryDto) {
    return this.service.findPayrollPeriods(req.user as JwtPayload, query);
  }

  @Post('periods/:id/calculate')
  @Permissions('payroll.calculate')
  calculatePayrollPeriod(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CalculatePayrollDto) {
    return this.service.calculatePayrollPeriod(req.user as JwtPayload, id, dto.employeeProfileIds);
  }

  @Post('periods/:id/review')
  @Permissions('payroll.review')
  reviewPayrollPeriod(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.transitionPayrollPeriod(req.user as JwtPayload, id, 'REVIEWED');
  }

  @Post('periods/:id/approve')
  @Permissions('payroll.approve')
  approvePayrollPeriod(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.transitionPayrollPeriod(req.user as JwtPayload, id, 'APPROVED');
  }

  @Post('periods/:id/finalize')
  @Permissions('payroll.finalize')
  finalizePayrollPeriod(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.transitionPayrollPeriod(req.user as JwtPayload, id, 'FINALIZED');
  }

  @Get('periods/:id/records')
  @Permissions('payroll.view')
  findPeriodRecords(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.findPeriodRecords(req.user as JwtPayload, id);
  }

  @Get('periods/:id/payslips.zip')
  @Permissions('payroll.view')
  bulkPayslips(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string, @Res({ passthrough: true }) res: Response) {
    return this.service.bulkPayslipZip(req.user as JwtPayload, id).then((result) => { res.set({ 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="payslips-${id}.zip"`, 'Cache-Control': 'private, no-store', 'X-Payslip-Success': String(result.successful), 'X-Payslip-Failed': String(result.failed) }); return new StreamableFile(result.archive); });
  }

  @Get('periods/:id/summary')
  @Permissions('payroll.view')
  getPeriodSummary(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.getPeriodSummary(req.user as JwtPayload, id);
  }

  @Get('my/records')
  findMyPayrollRecords(@Req() req: AuthenticatedRequest) {
    return this.service.findMyPayrollRecords(req.user as JwtPayload);
  }

  @Get('records/:id')
  findPayrollRecord(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.findPayrollRecord(req.user as JwtPayload, id);
  }

  @Get('records/:id/pdf')
  pdf(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string, @Res({ passthrough: true }) res: Response) {
    return this.service.payslipPdf(req.user as JwtPayload, id).then((pdf) => { res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="payslip-${id}.pdf"`, 'Cache-Control': 'private, no-store' }); return new StreamableFile(pdf); });
  }
}
