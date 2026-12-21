import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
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
import type { Response } from "express";
import { AuthenticatedRequest } from "../auth/auth.types";
import { UploadedFile as UploadedBinaryFile } from "../common/uploaded-file";
import {
  PolicyAckQueryDto,
  PolicyCategoryDto,
  PolicyFieldDto,
  PolicyInputDto,
  PolicyListQueryDto,
} from "./policies.dto";
import { PoliciesService } from "./policies.service";

const MAX_POLICY_BYTES = 50 * 1024 * 1024;

@Controller("policies")
export class PoliciesController {
  constructor(private readonly policies: PoliciesService) {}

  @Get("dashboard") dashboard(@Req() req: AuthenticatedRequest) {
    return this.policies.dashboard(req.user!);
  }
  @Get("mine") mine(@Req() req: AuthenticatedRequest) {
    return this.policies.myPolicies(req.user!);
  }
  @Get("audience-options") audienceOptions(@Req() req: AuthenticatedRequest) { return this.policies.audienceOptions(req.user!); }
  @Get("audit") audit(@Req() req: AuthenticatedRequest, @Query("page") page?: string, @Query("limit") limit?: string) { return this.policies.auditHistory(req.user!, Number(page) || 1, Number(limit) || 50); }
  @Get("categories") categories(@Req() req: AuthenticatedRequest) {
    return this.policies.categories(req.user!);
  }
  @Post("categories") createCategory(
    @Req() req: AuthenticatedRequest,
    @Body() dto: PolicyCategoryDto,
  ) {
    return this.policies.createCategory(req.user!, dto);
  }
  @Patch("categories/:id") updateCategory(
    @Req() req: AuthenticatedRequest,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: PolicyCategoryDto,
  ) {
    return this.policies.updateCategory(req.user!, id, dto);
  }
  @Delete("categories/:id") archiveCategory(
    @Req() req: AuthenticatedRequest,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.policies.archiveCategory(req.user!, id);
  }
  @Get("fields") fields(@Req() req: AuthenticatedRequest) {
    return this.policies.fields(req.user!);
  }
  @Post("fields") createField(
    @Req() req: AuthenticatedRequest,
    @Body() dto: PolicyFieldDto,
  ) {
    return this.policies.createField(req.user!, dto);
  }
  @Patch("fields/reorder") reorderFields(
    @Req() req: AuthenticatedRequest,
    @Body() body: { fields: Array<{ id: string; position: number }> },
  ) {
    return this.policies.fieldsSavePosition(req.user!, body.fields);
  }
  @Patch("fields/:id") updateField(
    @Req() req: AuthenticatedRequest,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: PolicyFieldDto,
  ) {
    return this.policies.updateField(req.user!, id, dto);
  }
  @Get("acknowledgements") acknowledgements(
    @Req() req: AuthenticatedRequest,
    @Query() q: PolicyAckQueryDto,
  ) {
    return this.policies.acknowledgements(req.user!, q);
  }
  @Get() list(
    @Req() req: AuthenticatedRequest,
    @Query() q: PolicyListQueryDto,
  ) {
    return this.policies.list(req.user!, q);
  }
  @Get(":id/versions") history(@Req() req: AuthenticatedRequest, @Param("id", ParseUUIDPipe) id: string) { return this.policies.history(req.user!, id); }
  @Post() create(
    @Req() req: AuthenticatedRequest,
    @Body() dto: PolicyInputDto,
  ) {
    return this.policies.create(req.user!, dto);
  }
  @Post(":id/versions") revise(
    @Req() req: AuthenticatedRequest,
    @Param("id", ParseUUIDPipe) id: string,
    @Body("revisionNotes") notes?: string,
  ) {
    return this.policies.revise(req.user!, id, notes);
  }
  @Post(":id/versions/:versionId/publish") publish(
    @Req() req: AuthenticatedRequest,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("versionId", ParseUUIDPipe) versionId: string,
  ) {
    return this.policies.publish(req.user!, id, versionId);
  }
  @Patch(":id/versions/:versionId") updateDraft(
    @Req() req: AuthenticatedRequest,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("versionId", ParseUUIDPipe) versionId: string,
    @Body() dto: PolicyInputDto,
  ) {
    return this.policies.updateDraft(req.user!, id, versionId, dto);
  }
  @Post(":id/versions/:versionId/document")
  @UseInterceptors(
    FileInterceptor("file", {
      limits: { fileSize: MAX_POLICY_BYTES, files: 1 },
    }),
  )
  upload(
    @Req() req: AuthenticatedRequest,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("versionId", ParseUUIDPipe) versionId: string,
    @UploadedFile() file?: UploadedBinaryFile,
  ) {
    return this.policies.upload(req.user!, id, versionId, file);
  }
  @Get(":id/versions/:versionId/document")
  async document(
    @Req() req: AuthenticatedRequest,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("versionId", ParseUUIDPipe) versionId: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    const file = await this.policies.document(req.user!, id, versionId);
    response.setHeader("Content-Type", file.mimeType);
    response.setHeader(
      "Content-Disposition",
      `attachment; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
    );
    response.setHeader("Cache-Control", "private, no-store, max-age=0");
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader(
      "Content-Security-Policy",
      "sandbox; default-src 'none';",
    );
    return new StreamableFile(file.data);
  }
  @Post(":id/versions/:versionId/acknowledge") acknowledge(
    @Req() req: AuthenticatedRequest,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("versionId", ParseUUIDPipe) versionId: string,
  ) {
    return this.policies.acknowledge(req.user!, id, versionId);
  }
  @Post(":id/archive") archive(
    @Req() req: AuthenticatedRequest,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.policies.archive(req.user!, id);
  }
  @Delete(":id") removeDraft(@Req() req: AuthenticatedRequest, @Param("id", ParseUUIDPipe) id: string) { return this.policies.removeDraft(req.user!, id); }
  @Get(":id/versions/:versionId") version(
    @Req() req: AuthenticatedRequest,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("versionId", ParseUUIDPipe) versionId: string,
  ) {
    return this.policies.get(req.user!, id, versionId);
  }
  @Get(":id") get(
    @Req() req: AuthenticatedRequest,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.policies.get(req.user!, id);
  }
}
