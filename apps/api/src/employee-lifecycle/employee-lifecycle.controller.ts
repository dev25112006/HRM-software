import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  ParseEnumPipe,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  Res,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import {
  EmployeeLifecycleApprovalStep,
  EmployeeLifecycleType,
} from "@prisma/client";
import type { Response } from "express";
import { AuthenticatedRequest } from "../auth/auth.types";
import { JwtPayload } from "../auth/crypto";
import { Permissions } from "../auth/decorators/permissions.decorator";
import { UploadedFile as UploadedBinaryFile } from "../common/uploaded-file";
import {
  CreateLifecycleCaseDto,
  CreateLifecycleTaskDto,
  CreateLifecycleTemplateDto,
  LifecycleApprovalDto,
  LifecycleCaseQueryDto,
  LifecycleTaskCommentDto,
  ResignationRequestDto,
  UpdateLifecycleCaseDto,
  UpdateLifecycleTaskDto,
  UpdateLifecycleTemplateDto,
} from "./employee-lifecycle.dto";
import { EmployeeLifecycleService } from "./employee-lifecycle.service";

const MAX_ATTACHMENT_BYTES = 50 * 1024 * 1024;

@Controller("lifecycle")
export class EmployeeLifecycleController {
  constructor(private readonly lifecycle: EmployeeLifecycleService) {}

  @Get("dashboard")
  dashboard(@Req() req: AuthenticatedRequest) {
    return this.lifecycle.dashboard(req.user as JwtPayload);
  }

  @Get("cases")
  listCases(
    @Req() req: AuthenticatedRequest,
    @Query() query: LifecycleCaseQueryDto,
  ) {
    return this.lifecycle.listCases(req.user as JwtPayload, query);
  }

  @Get("me")
  @Permissions("lifecycle.self")
  myCases(@Req() req: AuthenticatedRequest) {
    return this.lifecycle.myCases(req.user as JwtPayload);
  }

  @Post("me/resignation")
  @Permissions("lifecycle.self")
  requestResignation(
    @Req() req: AuthenticatedRequest,
    @Body() input: ResignationRequestDto,
  ) {
    return this.lifecycle.requestResignation(req.user as JwtPayload, input);
  }

  @Get("employees/options")
  @Permissions("lifecycle.manage")
  employeeOptions(@Req() req: AuthenticatedRequest) {
    return this.lifecycle.employeeOptions(req.user as JwtPayload);
  }

  @Get("templates")
  templates(
    @Req() req: AuthenticatedRequest,
    @Query("type", new ParseEnumPipe(EmployeeLifecycleType, { optional: true }))
    type?: EmployeeLifecycleType,
  ) {
    return this.lifecycle.listTemplates(req.user as JwtPayload, type);
  }

  @Post("templates")
  @Permissions("lifecycle.templates.manage")
  createTemplate(
    @Req() req: AuthenticatedRequest,
    @Body() input: CreateLifecycleTemplateDto,
  ) {
    return this.lifecycle.createTemplate(req.user as JwtPayload, input);
  }

  @Patch("templates/:templateId")
  @Permissions("lifecycle.templates.manage")
  updateTemplate(
    @Req() req: AuthenticatedRequest,
    @Param("templateId", ParseUUIDPipe) templateId: string,
    @Body() input: UpdateLifecycleTemplateDto,
  ) {
    return this.lifecycle.updateTemplate(
      req.user as JwtPayload,
      templateId,
      input,
    );
  }

  @Post("onboarding")
  @Permissions("lifecycle.manage")
  createOnboarding(
    @Req() req: AuthenticatedRequest,
    @Body() input: CreateLifecycleCaseDto,
  ) {
    return this.lifecycle.createOnboarding(req.user as JwtPayload, input);
  }

  @Post("offboarding")
  createOffboarding(
    @Req() req: AuthenticatedRequest,
    @Body() input: CreateLifecycleCaseDto,
  ) {
    return this.lifecycle.createOffboarding(req.user as JwtPayload, input);
  }

  @Get("cases/:caseId")
  getCase(
    @Req() req: AuthenticatedRequest,
    @Param("caseId", ParseUUIDPipe) caseId: string,
  ) {
    return this.lifecycle.getCase(req.user as JwtPayload, caseId);
  }

  @Patch("cases/:caseId")
  updateCase(
    @Req() req: AuthenticatedRequest,
    @Param("caseId", ParseUUIDPipe) caseId: string,
    @Body() input: UpdateLifecycleCaseDto,
  ) {
    return this.lifecycle.updateCase(req.user as JwtPayload, caseId, input);
  }

  @Post("cases/:caseId/approvals/:step")
  decideApproval(
    @Req() req: AuthenticatedRequest,
    @Param("caseId", ParseUUIDPipe) caseId: string,
    @Param("step", new ParseEnumPipe(EmployeeLifecycleApprovalStep))
    step: EmployeeLifecycleApprovalStep,
    @Body() input: LifecycleApprovalDto,
  ) {
    return this.lifecycle.decideApproval(
      req.user as JwtPayload,
      caseId,
      step,
      input,
    );
  }

  @Post("cases/:caseId/tasks")
  createTask(
    @Req() req: AuthenticatedRequest,
    @Param("caseId", ParseUUIDPipe) caseId: string,
    @Body() input: CreateLifecycleTaskDto,
  ) {
    return this.lifecycle.createTask(req.user as JwtPayload, caseId, input);
  }

  @Patch("tasks/:taskId")
  updateTask(
    @Req() req: AuthenticatedRequest,
    @Param("taskId", ParseUUIDPipe) taskId: string,
    @Body() input: UpdateLifecycleTaskDto,
  ) {
    return this.lifecycle.updateTask(req.user as JwtPayload, taskId, input);
  }

  @Post("tasks/:taskId/comments")
  addTaskComment(
    @Req() req: AuthenticatedRequest,
    @Param("taskId", ParseUUIDPipe) taskId: string,
    @Body() input: LifecycleTaskCommentDto,
  ) {
    return this.lifecycle.addTaskComment(req.user as JwtPayload, taskId, input);
  }

  @Post("tasks/:taskId/attachments")
  @UseInterceptors(
    FileInterceptor("file", {
      limits: { fileSize: MAX_ATTACHMENT_BYTES, files: 1 },
    }),
  )
  uploadTaskAttachment(
    @Req() req: AuthenticatedRequest,
    @Param("taskId", ParseUUIDPipe) taskId: string,
    @UploadedFile() file?: UploadedBinaryFile,
  ) {
    return this.lifecycle.uploadTaskAttachment(
      req.user as JwtPayload,
      taskId,
      file,
    );
  }

  @Get("attachments/:attachmentId")
  async readTaskAttachment(
    @Req() req: AuthenticatedRequest,
    @Param("attachmentId", ParseUUIDPipe) attachmentId: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    const file = await this.lifecycle.readTaskAttachment(
      req.user as JwtPayload,
      attachmentId,
    );
    response.setHeader("Content-Type", file.mimeType);
    response.setHeader(
      "Content-Disposition",
      `attachment; filename*=UTF-8''${encodeURIComponent(file.filename)}`,
    );
    response.setHeader("Cache-Control", "private, no-store, max-age=0");
    response.setHeader("X-Content-Type-Options", "nosniff");
    return new StreamableFile(file.data);
  }

  @Post("cases/:caseId/reminders")
  remind(
    @Req() req: AuthenticatedRequest,
    @Param("caseId", ParseUUIDPipe) caseId: string,
  ) {
    return this.lifecycle.remind(req.user as JwtPayload, caseId);
  }

  @Post("cases/:caseId/cancel")
  cancel(
    @Req() req: AuthenticatedRequest,
    @Param("caseId", ParseUUIDPipe) caseId: string,
    @Body() input: { reason?: string } = {},
  ) {
    if (
      input.reason !== undefined &&
      (typeof input.reason !== "string" || input.reason.length > 3000)
    ) {
      throw new BadRequestException(
        "Cancellation reason must be 3000 characters or fewer",
      );
    }
    return this.lifecycle.cancelCase(
      req.user as JwtPayload,
      caseId,
      input.reason,
    );
  }

  @Post("cases/:caseId/complete")
  complete(
    @Req() req: AuthenticatedRequest,
    @Param("caseId", ParseUUIDPipe) caseId: string,
  ) {
    return this.lifecycle.completeCase(req.user as JwtPayload, caseId);
  }
}
