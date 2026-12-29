import { BadRequestException, Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Req, Res, StreamableFile, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { AuthenticatedRequest } from '../auth/auth.types';
import { Permissions } from '../auth/decorators/permissions.decorator';
import { AssetRequestDto, AssignAssetDto, BulkAssetAssignmentDto, CreateAssetDto, CreateSupportTicketDto, ResolveAssetRequestDto, ReturnAssetDto, TicketCommentDto, TicketManagementDto, TrainingAssignmentDto, TrainingProgramDto, UpdateAssetDto, UpdateTrainingProgramDto } from './employee-experience.dto';
import { EmployeeExperienceService } from './employee-experience.service';
import { fileUploadLimitBytes } from '../documents/file-upload-limits';
import type { UploadedFile as UploadedBinaryFile } from '../common/uploaded-file';

const MAX_ATTACHMENT_BYTES = 50 * 1024 * 1024;

@Controller('training')
export class TrainingController {
  constructor(private readonly service: EmployeeExperienceService) {}
  @Get('me') @Permissions('training.self') mine(@Req() req: AuthenticatedRequest) { return this.service.myTraining(req.user!); }
  @Get('catalog') @Permissions('training.self') catalog(@Req() req: AuthenticatedRequest) { return this.service.trainingCatalog(req.user!); }
  @Get('management') @Permissions('training.manage') management(@Req() req: AuthenticatedRequest) { return this.service.manageTraining(req.user!); }
  @Get('management/options') @Permissions('training.manage') options(@Req() req: AuthenticatedRequest) { return this.service.trainingManagementOptions(req.user!); }
  @Get('management/enrollments') @Permissions('training.manage') enrollments(@Req() req: AuthenticatedRequest) { return this.service.trainingEnrollments(req.user!); }
  @Post('catalog/:programId/enroll') @Permissions('training.self') enroll(@Req() req: AuthenticatedRequest, @Param('programId', ParseUUIDPipe) id: string) { return this.service.enrollSelfTraining(req.user!, id); }
  @Post('programs') @Permissions('training.manage') create(@Req() req: AuthenticatedRequest, @Body() input: TrainingProgramDto) { return this.service.createTraining(req.user!, input); }
  @Patch('programs/:programId') @Permissions('training.manage') update(@Req() req: AuthenticatedRequest, @Param('programId', ParseUUIDPipe) id: string, @Body() input: UpdateTrainingProgramDto) { return this.service.updateTraining(req.user!, id, input); }
  @Post('programs/:programId/assign') @Permissions('training.manage') assign(@Req() req: AuthenticatedRequest, @Param('programId', ParseUUIDPipe) programId: string, @Body() input: TrainingAssignmentDto) { return this.service.assignTraining(req.user!, programId, input); }
  @Post('enrollments/:id/start') @Permissions('training.self') start(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) { return this.service.startTraining(req.user!, id); }
  @Post('enrollments/:id/request-completion') @Permissions('training.self') requestCompletion(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) { return this.service.requestTrainingCompletion(req.user!, id); }
  @Post('enrollments/:id/complete') @Permissions('training.manage') complete(@Req() req: AuthenticatedRequest, @Param('id', ParseUUIDPipe) id: string) { return this.service.completeTraining(req.user!, id); }
}

@Controller('helpdesk')
export class HelpdeskController {
  constructor(private readonly service: EmployeeExperienceService) {}
  @Get('me') @Permissions('helpdesk.self') mine(@Req() req: AuthenticatedRequest) { return this.service.myTickets(req.user!); }
  @Get('management') @Permissions('helpdesk.manage') management(@Req() req: AuthenticatedRequest) { return this.service.manageTickets(req.user!); }
  @Get('management/departments') @Permissions('helpdesk.manage') managementDepartments(@Req() req: AuthenticatedRequest) { return this.service.helpdeskDepartments(req.user!, true); }
  @Get('departments') @Permissions('helpdesk.self') departments(@Req() req: AuthenticatedRequest) { return this.service.helpdeskDepartments(req.user!); }
  // The service authorizes self-service employees and helpdesk managers separately.
  @Post() create(@Req() req: AuthenticatedRequest, @Body() input: CreateSupportTicketDto) { return this.service.createTicket(req.user!, input); }
  @Get('attachments/:attachmentId') async attachment(@Req() req: AuthenticatedRequest, @Param('attachmentId', ParseUUIDPipe) id: string, @Res({ passthrough: true }) response: Response) {
    const file = await this.service.ticketAttachment(req.user!, id);
    response.setHeader('Content-Type', file.mimeType); response.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(file.filename)}`);
    response.setHeader('Cache-Control', 'private, no-store, max-age=0'); response.setHeader('X-Content-Type-Options', 'nosniff');
    return new StreamableFile(file.data);
  }
  // The service checks either ticket-owner or helpdesk-manager permission and scopes access to the caller.
  @Get(':ticketId') detail(@Req() req: AuthenticatedRequest, @Param('ticketId', ParseUUIDPipe) id: string) { return this.service.ticketDetail(req.user!, id); }
  @Post(':ticketId/comments') comment(@Req() req: AuthenticatedRequest, @Param('ticketId', ParseUUIDPipe) id: string, @Body() input: TicketCommentDto) { return this.service.addTicketComment(req.user!, id, input); }
  @Post(':ticketId/attachments') @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_ATTACHMENT_BYTES, files: 1 } }))
  attach(@Req() req: AuthenticatedRequest, @Param('ticketId', ParseUUIDPipe) id: string, @UploadedFile() file?: { buffer: Buffer; originalname: string; mimetype: string; size: number }) { return this.service.uploadTicketAttachment(req.user!, id, file); }
  @Patch(':ticketId') @Permissions('helpdesk.manage') update(@Req() req: AuthenticatedRequest, @Param('ticketId', ParseUUIDPipe) id: string, @Body() input: TicketManagementDto) { return this.service.updateTicket(req.user!, id, input); }
}

@Controller('assets')
export class AssetsController {
  constructor(private readonly service: EmployeeExperienceService) {}
  @Get('me') @Permissions('assets.self') mine(@Req() req: AuthenticatedRequest) { return this.service.myAssets(req.user!); }
  @Get('requests/me') @Permissions('assets.self') myRequests(@Req() req: AuthenticatedRequest) { return this.service.assetRequests(req.user!); }
  @Get('management') @Permissions('assets.manage') management(@Req() req: AuthenticatedRequest) { return this.service.manageAssets(req.user!); }
  @Get('management/employees') @Permissions('assets.manage') employees(@Req() req: AuthenticatedRequest) { return this.service.assetEmployeeOptions(req.user!); }
  @Get('management/requests') @Permissions('assets.manage') manageRequests(@Req() req: AuthenticatedRequest) { return this.service.assetRequests(req.user!, true); }
  @Post() @Permissions('assets.manage') create(@Req() req: AuthenticatedRequest, @Body() input: CreateAssetDto) { return this.service.createAsset(req.user!, input); }
  @Post('import') @Permissions('assets.manage') @UseInterceptors(FileInterceptor('file', { limits: { fileSize: Math.min(5 * 1024 * 1024, fileUploadLimitBytes('employee-documents')), files: 1 } }))
  importCsv(@Req() req: AuthenticatedRequest, @UploadedFile() file?: UploadedBinaryFile) {
    if (!file || !/\.csv$/i.test(file.originalname)) throw new BadRequestException('Choose a valid CSV file.');
    return this.service.importAssetsCsv(req.user!, file);
  }
  @Post('assignments/bulk') @Permissions('assets.manage') bulkAssign(@Req() req: AuthenticatedRequest, @Body() input: BulkAssetAssignmentDto) { return this.service.bulkAssignAssets(req.user!, input); }
  @Post(':assetId/assignments') @Permissions('assets.manage') assign(@Req() req: AuthenticatedRequest, @Param('assetId', ParseUUIDPipe) id: string, @Body() input: AssignAssetDto) { return this.service.assignAsset(req.user!, id, input); }
  @Post('assignments/:assignmentId/return') @Permissions('assets.manage') return(@Req() req: AuthenticatedRequest, @Param('assignmentId', ParseUUIDPipe) id: string, @Body() input: ReturnAssetDto) { return this.service.returnAsset(req.user!, id, input); }
  @Get(':assetId/history') @Permissions('assets.manage') history(@Req() req: AuthenticatedRequest, @Param('assetId', ParseUUIDPipe) id: string) { return this.service.assetHistory(req.user!, id); }
  @Patch(':assetId') @Permissions('assets.manage') update(@Req() req: AuthenticatedRequest, @Param('assetId', ParseUUIDPipe) id: string, @Body() input: UpdateAssetDto) { return this.service.updateAsset(req.user!, id, input); }
  @Post(':assetId/requests') @Permissions('assets.self') request(@Req() req: AuthenticatedRequest, @Param('assetId', ParseUUIDPipe) id: string, @Body() input: AssetRequestDto) { return this.service.createAssetRequest(req.user!, id, input); }
  @Patch('management/requests/:requestId') @Permissions('assets.manage') resolveRequest(@Req() req: AuthenticatedRequest, @Param('requestId', ParseUUIDPipe) id: string, @Body() input: ResolveAssetRequestDto) { return this.service.resolveAssetRequest(req.user!, id, input); }
}
