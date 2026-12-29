import {
  Controller,
  Get,
  Post,
  Patch,
  Body,
  Param,
  Query,
  ParseUUIDPipe,
  Req,
  UseGuards,
  UseInterceptors,
  UploadedFile,
  Delete,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { UploadedFile as UploadedBinaryFile } from '../common/uploaded-file';
import { AuthenticatedRequest } from '../auth/auth.types';
import { EmployeesService } from './employees.service';
import { JwtPayload } from '../auth/crypto';
import { CreateEmployeeDto } from './dto/create-employee.dto';
import { UpdateEmployeeDto } from './dto/update-employee.dto';
import { UpdateStatusDto } from './dto/update-status.dto';
import { EmployeeArchiveDto } from './dto/employee-archive.dto';
import { QueryEmployeesDto } from './dto/query-employees.dto';
import { UpdateOwnProfileDto } from './dto/update-own-profile.dto';
import { CreateBranchDto, CreateDesignationDto, UpdateBranchDto } from './dto/employee-profile-details.dto';
import { CreateEmployeeProfileOptionDto } from './dto/employee-profile-option.dto';
import { Permissions } from '../auth/decorators/permissions.decorator';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';

@Controller('employees')
export class EmployeesController {
  constructor(private readonly service: EmployeesService) {}

  @Get()
  @Permissions('employees.view')
  findAll(@Req() req: AuthenticatedRequest, @Query() query: QueryEmployeesDto) {
    return this.service.findAll(req.user as JwtPayload, query);
  }

  @Get('stats')
  @Permissions('employees.view')
  getStats(@Req() req: AuthenticatedRequest) {
    return this.service.getStats(req.user as JwtPayload);
  }

  @Get('data-quality')
  @Permissions('employees.view')
  @Roles('org_admin', 'hr_manager')
  @UseGuards(RolesGuard)
  getDataQualityReport(@Req() req: AuthenticatedRequest) {
    return this.service.getDataQualityReport(req.user as JwtPayload);
  }

  // The service binds this lookup to the authenticated user and organization;
  // it intentionally has no employee id parameter or management permission.
  @Get('me')
  findMe(@Req() req: AuthenticatedRequest) {
    return this.service.findMe(req.user as JwtPayload);
  }

  @Patch('me')
  updateMe(@Req() req: AuthenticatedRequest, @Body() dto: UpdateOwnProfileDto) {
    return this.service.updateMe(req.user as JwtPayload, dto);
  }

  @Get('profile-options')
  @Permissions('employees.view')
  listProfileOptions(@Req() req: AuthenticatedRequest) {
    return this.service.listProfileOptions(req.user as JwtPayload);
  }

  @Post('profile-options')
  @Permissions('employees.update')
  createProfileOption(@Req() req: AuthenticatedRequest, @Body() dto: CreateEmployeeProfileOptionDto) {
    return this.service.createProfileOption(req.user as JwtPayload, dto);
  }

  @Get('departments')
  @Permissions('employees.view')
  listDepartments(@Req() req: AuthenticatedRequest) {
    return this.service.listDepartments(req.user as JwtPayload);
  }

  @Get('branches')
  @Permissions('employees.view')
  listBranches(@Req() req: AuthenticatedRequest) {
    return this.service.listBranches(req.user as JwtPayload);
  }

  @Get('designations')
  @Permissions('employees.view')
  listDesignations(@Req() req: AuthenticatedRequest) {
    return this.service.listDesignations(req.user as JwtPayload);
  }

  @Post('branches')
  @Permissions('employees.create')
  createBranch(@Req() req: AuthenticatedRequest, @Body() dto: CreateBranchDto) {
    return this.service.createBranch(req.user as JwtPayload, dto);
  }

  @Get('branches/management')
  @Permissions('employees.update')
  listBranchDetails(@Req() req: AuthenticatedRequest) {
    return this.service.listBranchDetails(req.user as JwtPayload);
  }

  @Patch('branches/:id')
  @Permissions('employees.update')
  updateBranch(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateBranchDto) {
    return this.service.updateBranch(req.user as JwtPayload, id, dto);
  }

  @Post('designations')
  @Permissions('employees.create')
  createDesignation(@Req() req: AuthenticatedRequest, @Body() dto: CreateDesignationDto) {
    return this.service.createDesignation(req.user as JwtPayload, dto);
  }

  @Get(':id/profile')
  @Permissions('employees.view')
  findProfile(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.findProfile(req.user as JwtPayload, id);
  }

  @Get(':id')
  @Permissions('employees.view')
  findOne(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.findOne(req.user as JwtPayload, id);
  }

  @Post(':id/photo')
  @Permissions('employees.update')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 5 * 1024 * 1024, files: 1 } }))
  uploadProfilePhoto(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string, @UploadedFile() file?: UploadedBinaryFile) {
    return this.service.uploadProfilePhoto(req.user as JwtPayload, id, file);
  }

  @Delete(':id/photo')
  @Permissions('employees.update')
  removeProfilePhoto(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.removeProfilePhoto(req.user as JwtPayload, id);
  }

  @Post()
  @Permissions('employees.create')
  create(@Req() req: AuthenticatedRequest, @Body() dto: CreateEmployeeDto) {
    return this.service.create(req.user as JwtPayload, dto, (req as AuthenticatedRequest & { requestId?: string }).requestId);
  }

  @Post('import-csv')
  @Permissions('employees.create')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 5 * 1024 * 1024, files: 1 } }))
  importCsv(@Req() req: AuthenticatedRequest, @UploadedFile() file?: UploadedBinaryFile) {
    return this.service.importCsv(req.user as JwtPayload, file);
  }

  @Patch(':id')
  @Permissions('employees.update')
  update(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateEmployeeDto) {
    return this.service.update(req.user as JwtPayload, id, dto);
  }

  @Patch(':id/status')
  @Permissions('employees.deactivate')
  updateStatus(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateStatusDto) {
    return this.service.updateStatus(req.user as JwtPayload, id, dto);
  }

  @Post(':id/archive')
  @Permissions('employees.deactivate')
  archive(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() dto: EmployeeArchiveDto) {
    return this.service.archive(req.user as JwtPayload, id, dto.reason);
  }

  @Post(':id/restore')
  @Permissions('employees.deactivate')
  restore(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.restore(req.user as JwtPayload, id);
  }

  @Delete(':id')
  deletePermanently(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.deletePermanently(req.user as JwtPayload, id);
  }
}

