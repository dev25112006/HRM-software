import { Body, Controller, Get, Headers, Param, Post, Req, Res, UnauthorizedException, UseGuards } from '@nestjs/common';
import { IsArray, IsBoolean, IsDateString, IsEmail, IsIn, IsInt, IsObject, IsOptional, IsString, Max, Min, MinLength } from 'class-validator';
import type { Request, Response } from 'express';
import { Public } from '../auth/decorators/public.decorator';
import { AuthenticatedRequest } from '../auth/auth.types';
import { PlatformGuard } from '../platform/platform.guard';
import { PlatformPermissions } from '../platform/platform.decorator';
import { CommerceService } from './commerce.service';
import { Patch } from '@nestjs/common';
import { PayuConfigurationDto } from './payu-configuration.dto';

class OrderDto {
  @IsString() @MinLength(2) productSlug!: string;
  @IsString() @MinLength(2) planKey!: string;
  @IsIn(['MONTHLY', 'YEARLY', 'SIX_MONTHLY', 'ONE_TIME']) interval!: 'MONTHLY' | 'YEARLY' | 'SIX_MONTHLY' | 'ONE_TIME';
  @IsString() currency!: string;
  @IsOptional() @IsString() discountCode?: string;
  @IsString() @MinLength(2) organizationName!: string;
  @IsString() @MinLength(2) organizationSlug!: string;
  @IsString() @MinLength(2) ownerName!: string;
  @IsEmail() ownerEmail!: string;
}
class ApprovedOrderDto {
  @IsIn(['essential', 'complete-ai']) plan!: 'essential' | 'complete-ai';
  @IsString() billingCountry!: string;
  @IsIn(['YEARLY', 'SIX_MONTHLY']) billingCycle!: 'YEARLY' | 'SIX_MONTHLY';
  @IsInt() @Min(0) @Max(100000) employeeCount!: number;
  @IsOptional() @IsString() discountCode?: string;
  @IsString() @MinLength(2) organizationName!: string;
  @IsString() @MinLength(2) organizationSlug!: string;
  @IsString() @MinLength(2) ownerName!: string;
  @IsEmail() ownerEmail!: string;
}

class ProductDto { @IsString() @MinLength(2) slug!: string; @IsString() @MinLength(2) name!: string; @IsOptional() @IsString() description?: string }
class PlanDto {
  @IsString() productId!: string;
  @IsString() key!: string;
  @IsString() name!: string;
  @IsOptional() @IsString() description?: string;
  @IsInt() @Min(0) @Max(2147483647) amountMinor!: number;
  @IsString() currency!: string;
  @IsIn(['MONTHLY', 'YEARLY', 'ONE_TIME']) interval!: 'MONTHLY' | 'YEARLY' | 'ONE_TIME';
  @IsOptional() @IsObject() entitlements?: Record<string, unknown>;
}
class ProductStatusDto { @IsBoolean() isActive!: boolean }
class PlanUpdateDto { @IsOptional() @IsString() @MinLength(2) name?: string; @IsOptional() @IsString() description?: string; @IsOptional() @IsInt() @Min(0) @Max(10000) tierRank?: number; @IsOptional() @IsBoolean() isActive?: boolean; @IsOptional() @IsObject() entitlements?: Record<string, unknown> }
class PriceDto { @IsInt() @Min(1) @Max(2147483647) amountMinor!: number; @IsString() currency!: string; @IsIn(['YEARLY', 'SIX_MONTHLY']) interval!: 'YEARLY' | 'SIX_MONTHLY'; @IsIn(['BASE', 'ADD_ON']) pricingKind!: 'BASE' | 'ADD_ON' }
class DiscountDto {
  @IsOptional() @IsString() id?: string;
  @IsString() name!: string;
  @IsOptional() @IsString() description?: string;
  @IsString() code!: string;
  @IsIn(['PERCENTAGE', 'FIXED_AMOUNT']) discountType!: 'PERCENTAGE' | 'FIXED_AMOUNT';
  @IsInt() @Min(1) @Max(2147483647) value!: number;
  @IsOptional() @IsString() currency?: string;
  @IsArray() @IsString({ each: true }) eligiblePlanKeys!: string[];
  @IsArray() @IsString({ each: true }) eligibleCurrencies!: string[];
  @IsArray() @IsIn(['MONTHLY', 'YEARLY', 'SIX_MONTHLY', 'ONE_TIME'], { each: true }) eligibleBillingCycles!: Array<'MONTHLY' | 'YEARLY' | 'SIX_MONTHLY' | 'ONE_TIME'>;
  @IsInt() @Min(0) minimumEmployees!: number;
  @IsBoolean() allowStacking!: boolean;
  @IsDateString() startsAt!: string;
  @IsDateString() expiresAt!: string;
  @IsOptional() @IsInt() @Min(1) maxUses?: number;
  @IsInt() @Min(1) maxUsesPerCustomer!: number;
  @IsBoolean() isActive!: boolean;
  @IsBoolean() isFoundingOffer!: boolean;
  @IsOptional() @IsBoolean() foundingOfferApproved?: boolean;
}
class PaymentSessionDto { @IsString() @MinLength(32) accessToken!: string }
class SandboxPaymentCompletionDto { @IsIn(['SUCCEEDED', 'FAILED', 'CANCELLED']) status!: 'SUCCEEDED' | 'FAILED' | 'CANCELLED' }

@Controller('api/v1')
export class CommerceController {
  constructor(private readonly commerce: CommerceService) {}

  @Public() @Get('products') products() { return this.commerce.products(); }
  @Public() @Get('pricing/approved') approvedPricing() { return this.commerce.approvedPricing(); }
  @Public() @Get('products/:productSlug/plans') productPlans(@Param('productSlug') slug: string) { return this.commerce.productPlans(slug); }

  @Get('me/workspaces') workspaces(@Req() req: AuthenticatedRequest) {
    if (!req.user?.sub) throw new UnauthorizedException();
    return this.commerce.workspaces(req.user.sub);
  }

  @Public() @Post('checkout/orders') createOrder(@Body() dto: OrderDto, @Headers('idempotency-key') key?: string) {
    if (!key) throw new UnauthorizedException('Idempotency-Key is required');
    return this.commerce.createOrder(dto, key);
  }

  @Public() @Post('checkout/approved-orders') createApprovedOrder(@Body() dto: ApprovedOrderDto, @Headers('idempotency-key') key?: string) {
    if (!key) throw new UnauthorizedException('Idempotency-Key is required');
    return this.commerce.createApprovedOrder(dto, key);
  }

  @Public() @Post('checkout/orders/:orderId/payment-session') paymentSession(@Param('orderId') id: string, @Body() dto: PaymentSessionDto) { return this.commerce.createPaymentSession(id, dto.accessToken); }

  @Public() @Get('checkout/payments/:paymentId/status') paymentStatus(@Param('paymentId') id: string) { return this.commerce.sandboxPaymentStatus(id); }

  @Public() @Post('payments/payu/return') async payuReturn(@Body() fields: Record<string, unknown>, @Res() response: Response) {
    const result = await this.commerce.processPayuNotification(fields);
    const appUrl = process.env.PUBLIC_APP_URL;
    if (!appUrl) throw new UnauthorizedException('PUBLIC_APP_URL_NOT_CONFIGURED');
    const destination = new URL('/checkout/result', appUrl);
    destination.searchParams.set('transactionId', result.transactionId);
    return response.redirect(303, destination.toString());
  }

  @Public() @Post('webhooks/payu') payuWebhook(@Body() fields: Record<string, unknown>) {
    return this.commerce.processPayuNotification(fields);
  }

  @Public() @Post('webhooks/payments/:provider') webhook(@Param('provider') provider: string, @Req() req: Request & { rawBody?: Buffer }, @Headers('x-payment-timestamp') timestamp?: string, @Headers('x-payment-signature') signature?: string) {
    if (!req.rawBody || !timestamp || !signature) throw new UnauthorizedException('INVALID_WEBHOOK');
    return this.commerce.processWebhook(provider, req.rawBody, timestamp, signature);
  }

  @Public() @Post('sandbox/payments/:paymentId/complete') sandboxComplete(@Param('paymentId') id: string, @Body() body: SandboxPaymentCompletionDto) {
    return this.commerce.completeSandboxPayment(id, body.status);
  }

  @Public() @Get('orders/:orderId') async order(@Param('orderId') id: string, @Req() req: Request) {
    const auth = req.headers.authorization;
    const token = typeof auth === 'string' && auth.startsWith('Bearer ') ? auth.slice(7) : '';
    if (!token) throw new UnauthorizedException();
    return this.commerce.getOrder(id, token);
  }

  @UseGuards(PlatformGuard) @PlatformPermissions('platform.plans.manage')
  @Post('admin/products') createProduct(@Body() dto: ProductDto, @Req() req: AuthenticatedRequest) { if (!req.user?.sub) throw new UnauthorizedException(); return this.commerce.createProduct(dto, req.user.sub); }

  @UseGuards(PlatformGuard) @PlatformPermissions('platform.tenants.view')
  @Get('admin/products') adminProducts() { return this.commerce.adminProducts(); }

  @UseGuards(PlatformGuard) @PlatformPermissions('platform.plans.manage')
  @Post('admin/plans') createPlan(@Body() dto: PlanDto, @Req() req: AuthenticatedRequest) { if (!req.user?.sub) throw new UnauthorizedException(); return this.commerce.createPlan(dto, req.user.sub); }

  @UseGuards(PlatformGuard) @PlatformPermissions('platform.plans.manage')
  @Get('admin/discounts') discounts() { return this.commerce.adminDiscounts(); }

  @UseGuards(PlatformGuard) @PlatformPermissions('platform.plans.manage')
  @Post('admin/discounts') createDiscount(@Body() dto: DiscountDto, @Req() req: AuthenticatedRequest) { if (!req.user?.sub) throw new UnauthorizedException(); return this.commerce.saveDiscount(dto, req.user.sub); }

  @UseGuards(PlatformGuard) @PlatformPermissions('platform.plans.manage')
  @Post('admin/discounts/:id/update') updateDiscount(@Param('id') id: string, @Body() dto: DiscountDto, @Req() req: AuthenticatedRequest) { if (!req.user?.sub) throw new UnauthorizedException(); return this.commerce.saveDiscount({ ...dto, id }, req.user.sub); }

  @UseGuards(PlatformGuard) @PlatformPermissions('platform.plans.manage')
  @Post('admin/plans/:planId/prices') createPrice(@Param('planId') id: string, @Body() dto: PriceDto, @Req() req: AuthenticatedRequest) { if (!req.user?.sub) throw new UnauthorizedException(); return this.commerce.createPrice(id, dto, req.user.sub); }

  @UseGuards(PlatformGuard) @PlatformPermissions('platform.tenants.manage')
  @Post('admin/products/:productId/status') productStatus(@Param('productId') id: string, @Body() dto: ProductStatusDto, @Req() req: AuthenticatedRequest) { if (!req.user?.sub) throw new UnauthorizedException(); return this.commerce.setProductStatus(id, dto.isActive, req.user.sub); }

  @UseGuards(PlatformGuard) @PlatformPermissions('platform.plans.manage')
  @Post('admin/plans/:planId/update') planStatus(@Param('planId') id: string, @Body() dto: PlanUpdateDto, @Req() req: AuthenticatedRequest) { if (!req.user?.sub) throw new UnauthorizedException(); return this.commerce.updatePlan(id, dto, req.user.sub); }

  @UseGuards(PlatformGuard) @PlatformPermissions('platform.tenants.view')
  @Get('admin/orders') orders() { return this.commerce.adminOrders(); }

  @UseGuards(PlatformGuard) @PlatformPermissions('platform.tenants.view')
  @Get('admin/payments') payments() { return this.commerce.adminPayments(); }

  @UseGuards(PlatformGuard) @PlatformPermissions('platform.tenants.view')
  @Get('admin/payments/payu/status') payuConfigurationStatus() { return this.commerce.payuConfigurationStatus(); }

  @UseGuards(PlatformGuard) @PlatformPermissions('platform.tenants.manage')
  @Patch('admin/payments/payu/config') updatePayuConfiguration(@Body() dto: PayuConfigurationDto, @Req() req: AuthenticatedRequest) {
    if (!req.user?.sub) throw new UnauthorizedException();
    return this.commerce.updatePayuConfiguration(dto, req.user.sub);
  }

  @UseGuards(PlatformGuard) @PlatformPermissions('platform.tenants.manage')
  @Post('admin/provisioning/:jobId/retry') retry(@Param('jobId') id: string, @Req() req: AuthenticatedRequest) {
    if (!req.user?.sub) throw new UnauthorizedException();
    return this.commerce.retryOutbox(id, req.user.sub);
  }

  @UseGuards(PlatformGuard) @PlatformPermissions('platform.tenants.manage')
  @Post('admin/orders/:orderId/confirmation-email/retry') retryConfirmation(@Param('orderId') id: string, @Req() req: AuthenticatedRequest) {
    if (!req.user?.sub) throw new UnauthorizedException();
    return this.commerce.retryConfirmationEmail(id, req.user.sub);
  }

  @UseGuards(PlatformGuard) @PlatformPermissions('platform.tenants.view')
  @Get('admin/development-mailbox/:email') developmentMailbox(@Param('email') email: string) { return this.commerce.devMailbox(email); }
}
