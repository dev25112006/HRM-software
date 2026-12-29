import {
  Body, Controller, Delete, Get, Header, Param, Patch, Post, Query, Req, Res, StreamableFile, UploadedFile, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { AuthenticatedRequest } from '../auth/auth.types';
import { UploadedFile as UploadedBinaryFile } from '../common/uploaded-file';
import { ProjectInput, ProjectPatch, ProjectQuery, TaskInput, TaskPatch, TaskQuery } from './projects.dto';
import { ProjectsService } from './projects.service';

const MAX_TASK_ATTACHMENT_BYTES = 50 * 1024 * 1024;

@Controller('projects')
export class ProjectsController {
  constructor(private readonly service: ProjectsService) {}

  @Get('tasks') tasks(@Req() request: AuthenticatedRequest, @Query() query: TaskQuery) {
    return this.service.tasks(request.user!, query);
  }

  @Get('members') members(@Req() request: AuthenticatedRequest) {
    return this.service.members(request.user!);
  }

  @Get('stats') stats(@Req() request: AuthenticatedRequest) {
    return this.service.stats(request.user!);
  }

  @Get('stats/summary') statsSummary(@Req() request: AuthenticatedRequest) {
    return this.service.statsSummary(request.user!);
  }

  @Post('tasks') createTask(@Req() request: AuthenticatedRequest, @Body() dto: TaskInput) {
    return this.service.createTask(request.user!, dto);
  }

  @Patch('tasks/:id') patchTask(@Req() request: AuthenticatedRequest, @Param('id') id: string, @Body() dto: TaskPatch) {
    return this.service.patchTask(request.user!, id, dto);
  }

  @Delete('tasks/:id') archiveTask(@Req() request: AuthenticatedRequest, @Param('id') id: string) {
    return this.service.archiveTask(request.user!, id);
  }

  @Post('tasks/:id/comments') comment(@Req() request: AuthenticatedRequest, @Param('id') id: string, @Body('body') body: string) {
    return this.service.comment(request.user!, id, body);
  }

  @Post('tasks/:taskId/attachments')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_TASK_ATTACHMENT_BYTES, files: 1 } }))
  uploadAttachment(@Req() request: AuthenticatedRequest, @Param('taskId') taskId: string, @UploadedFile() file?: UploadedBinaryFile) {
    return this.service.uploadAttachment(request.user!, taskId, file);
  }

  @Get('tasks/:taskId/attachments/:attachmentId')
  @Header('Cache-Control', 'private, no-store, max-age=0')
  async attachment(@Req() request: AuthenticatedRequest, @Param('taskId') taskId: string, @Param('attachmentId') attachmentId: string, @Res({ passthrough: true }) response: Response) {
    const attachment = await this.service.attachment(request.user!, taskId, attachmentId);
    response.setHeader('Content-Type', attachment.mimeType);
    response.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(attachment.fileName)}`);
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Content-Security-Policy', "sandbox; default-src 'none';");
    return new StreamableFile(attachment.data);
  }

  @Delete('tasks/:taskId/attachments/:attachmentId')
  removeAttachment(@Req() request: AuthenticatedRequest, @Param('taskId') taskId: string, @Param('attachmentId') attachmentId: string) {
    return this.service.removeAttachment(request.user!, taskId, attachmentId);
  }

  @Get() list(@Req() request: AuthenticatedRequest, @Query() query: ProjectQuery) {
    return this.service.list(request.user!, query);
  }

  @Post() create(@Req() request: AuthenticatedRequest, @Body() dto: ProjectInput) {
    return this.service.create(request.user!, dto);
  }

  @Get(':id') get(@Req() request: AuthenticatedRequest, @Param('id') id: string) {
    return this.service.get(request.user!, id);
  }

  @Patch(':id') update(@Req() request: AuthenticatedRequest, @Param('id') id: string, @Body() dto: ProjectPatch) {
    return this.service.update(request.user!, id, dto);
  }

  @Delete(':id') archive(@Req() request: AuthenticatedRequest, @Param('id') id: string) {
    return this.service.archive(request.user!, id);
  }
}
