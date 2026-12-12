import { Body, Controller, Delete, Get, Param, Patch, Post, Query, Req, Res } from '@nestjs/common';
import type { Response } from 'express';
import { AuthenticatedRequest } from '../auth/auth.types';
import { CreateVendorDto, CreateVendorPurchaseDto, UpdateVendorDto, VendorListQueryDto, VendorStatusDto } from './dto/vendor.dto';
import { VendorsService } from './vendors.service';

@Controller('vendors')
export class VendorsController {
  constructor(private readonly vendors: VendorsService) {}

  @Post()
  create(@Req() req: AuthenticatedRequest, @Body() dto: CreateVendorDto) { return this.vendors.create(req.user!, dto); }

  @Get('stats')
  stats(@Req() req: AuthenticatedRequest) { return this.vendors.stats(req.user!); }

  @Post('purchases')
  createPurchase(@Req() req: AuthenticatedRequest, @Body() dto: CreateVendorPurchaseDto) { return this.vendors.createPurchase(req.user!, dto); }

  @Get('purchases/:id')
  getPurchase(@Req() req: AuthenticatedRequest, @Param('id') id: string) { return this.vendors.getPurchase(req.user!, id); }

  @Get('export')
  async export(@Req() req: AuthenticatedRequest, @Query() query: VendorListQueryDto, @Res({ passthrough: true }) response: Response) {
    response.setHeader('Content-Type', 'text/csv; charset=utf-8');
    response.setHeader('Content-Disposition', 'attachment; filename="vendors.csv"');
    return this.vendors.exportCsv(req.user!, query);
  }

  @Get()
  list(@Req() req: AuthenticatedRequest, @Query() query: VendorListQueryDto) { return this.vendors.list(req.user!, query); }

  @Get(':id')
  get(@Req() req: AuthenticatedRequest, @Param('id') id: string) { return this.vendors.get(req.user!, id); }

  @Patch(':id/status')
  changeStatus(@Req() req: AuthenticatedRequest, @Param('id') id: string, @Body() dto: VendorStatusDto) { return this.vendors.changeStatus(req.user!, id, dto.status); }

  @Patch(':id')
  update(@Req() req: AuthenticatedRequest, @Param('id') id: string, @Body() dto: UpdateVendorDto) { return this.vendors.update(req.user!, id, dto); }

  @Delete(':id')
  archive(@Req() req: AuthenticatedRequest, @Param('id') id: string) { return this.vendors.archive(req.user!, id); }
}
