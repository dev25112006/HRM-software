import { Controller, Post, Body, Req, Res, Get, HttpException, HttpStatus, UnauthorizedException, GoneException, ForbiddenException, NotFoundException, Logger } from '@nestjs/common';
import type { Request, Response } from 'express';
import { AuthService } from './auth.service';
import { Public } from './decorators/public.decorator';
import { IsEmail, IsIn, IsOptional, IsString, IsBoolean, MaxLength, MinLength } from 'class-validator';

type AuthCookieSameSite = 'lax' | 'strict' | 'none';

class LoginDto {
  @IsEmail()
  email!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(1024)
  password!: string;

  @IsOptional() @IsBoolean()
  rememberMe?: boolean;
}

class LocalLoginLockoutResetDto {
  @IsEmail() @MaxLength(254)
  email!: string;
}

class PasswordResetRequestDto {
  @IsEmail() email!: string;
}

class PasswordResetDto {
  @IsString() @MinLength(32) token!: string;
  @IsString() @MinLength(12) @MaxLength(1024) password!: string;
  @IsString() @MinLength(12) @MaxLength(1024) confirmPassword!: string;
}

class FirstLoginPasswordChangeDto {
  @IsString() @MinLength(1) @MaxLength(1024)
  currentPassword!: string;
  @IsString() @MinLength(12) @MaxLength(1024)
  password!: string;
  @IsString() @MinLength(12) @MaxLength(1024)
  confirmPassword!: string;
}

class DemoLoginDto {
  @IsString()
  @IsIn(['platform_admin', 'org_admin', 'hr_manager', 'employee'])
  role!: string;
}

class ActivateOrganizationInviteDto {
  @IsString() @MinLength(32)
  token!: string;

  @IsString() @MinLength(12) @MaxLength(1024)
  password!: string;

  @IsOptional() @IsString() @MinLength(12) @MaxLength(1024)
  confirmPassword?: string;
}

@Controller('auth')
@Public()
export class AuthController {
  private readonly logger = new Logger(AuthController.name);
  private attempts = new Map<string, { count: number; resetAt: number }>();

  constructor(private readonly auth: AuthService) {}

  @Post('register')
  register() {
    throw new GoneException('PAID_CHECKOUT_REQUIRED');
  }

  private rateLimitConfig() {
    const configuredMax = Number(process.env.AUTH_LOGIN_RATE_LIMIT_MAX ?? 10);
    const configuredWindow = Number(process.env.AUTH_LOGIN_RATE_LIMIT_WINDOW_MS ?? 15 * 60 * 1000);
    return {
      max: Number.isSafeInteger(configuredMax) && configuredMax > 0 ? configuredMax : 10,
      windowMs: Number.isSafeInteger(configuredWindow) && configuredWindow > 0 ? configuredWindow : 15 * 60 * 1000,
    };
  }

  private clientIp(req: Request): string {
    const rawRemote = String(req.socket.remoteAddress ?? 'unknown').toLowerCase();
    const remote = rawRemote.startsWith('::ffff:') ? rawRemote.slice('::ffff:'.length) : rawRemote;
    const trustedProxies = new Set((process.env.TRUSTED_PROXY_IPS ?? '').split(',').map((value) => value.trim().toLowerCase()).filter(Boolean));
    if (!trustedProxies.has(remote)) return remote;
    const forwarded = req.headers['x-forwarded-for'];
    const firstForwarded = typeof forwarded === 'string' ? forwarded.split(',')[0]?.trim().toLowerCase() : undefined;
    return firstForwarded || remote;
  }

  private loginKey(ip: string, email: string) {
    return `login:${ip}:${email.trim().toLowerCase()}`;
  }

  private rateLimit(key: string) {
    const now = Date.now();
    const { max } = this.rateLimitConfig();
    const maxEntries = 10000;

    // Remove expired entries so the map cannot grow indefinitely.
    for (const [key, entry] of this.attempts) {
      if (entry.resetAt < now) this.attempts.delete(key);
    }

    // Bound memory usage if traffic comes from many distinct IPs.
    if (this.attempts.size >= maxEntries) {
      const oldestKey = this.attempts.keys().next().value;
      if (oldestKey) this.attempts.delete(oldestKey);
    }

    const entry = this.attempts.get(key);
    if (entry && entry.resetAt >= now && entry.count >= max) throw new HttpException('Too many failed login attempts. Please try again later.', HttpStatus.TOO_MANY_REQUESTS);
  }

  private recordFailedAttempt(key: string) {
    const now = Date.now();
    const { windowMs } = this.rateLimitConfig();
    const existing = this.attempts.get(key);
    if (!existing || existing.resetAt < now) this.attempts.set(key, { count: 1, resetAt: now + windowMs });
    else existing.count += 1;
  }

  private consumeRateLimit(key: string) {
    this.rateLimit(key);
    this.recordFailedAttempt(key);
  }

  private clearFailedAttempts(key: string) {
    this.attempts.delete(key);
  }

  private setCookies(res: Response, accessToken: string, refreshToken: string, rememberMe = false) {
    // Production startup requires an explicit policy. Lax is appropriate for
    // the documented same-site app/API custom-domain topology; cross-site
    // cookies require None + Secure and may still be blocked by browser policy.
    const sameSite = this.cookieSameSite();
    res.cookie('access_token', accessToken, { ...this.cookieOptions('/', sameSite), ...(rememberMe ? { maxAge: 15 * 60 * 1000 } : {}) });
    // Refresh token path '/auth' ensures it's only sent to auth routes
    res.cookie('refresh_token', refreshToken, { ...this.cookieOptions('/auth', sameSite), ...(rememberMe ? { maxAge: 7 * 24 * 60 * 60 * 1000 } : {}) });
    res.cookie('remember_me', rememberMe ? '1' : '0', { ...this.cookieOptions('/auth', sameSite), ...(rememberMe ? { maxAge: 7 * 24 * 60 * 60 * 1000 } : {}) });
  }

  private cookieSameSite(): AuthCookieSameSite {
    return (process.env.AUTH_COOKIE_SAME_SITE as AuthCookieSameSite | undefined) ?? 'lax';
  }

  private cookieOptions(path: string, sameSite = this.cookieSameSite()) {
    return {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production' || sameSite === 'none',
      sameSite,
      path,
    } as const;
  }

  private clearAuthCookies(res: Response, req: Request) {
    const paths: Record<string, string[]> = { access_token: ['/', '/auth'], refresh_token: ['/auth', '/'], remember_me: ['/auth', '/'] };
    const host = String(req.hostname ?? '').toLowerCase();
    const localDomain = process.env.NODE_ENV !== 'production' && ['localhost', '127.0.0.1'].includes(host) ? host : undefined;
    for (const [name, cookiePaths] of Object.entries(paths)) {
      for (const path of cookiePaths) {
        const options = this.cookieOptions(path);
        res.clearCookie(name, options);
        if (localDomain) res.clearCookie(name, { ...options, domain: localDomain });
      }
    }
  }

  private cookieValues(req: Request, name: string): string[] {
    const prefix = `${name}=`;
    return (req.headers.cookie ?? '').split(';').map((part) => part.trim()).filter((part) => part.startsWith(prefix)).map((part) => {
      const value = part.slice(prefix.length);
      try { return decodeURIComponent(value); } catch { return value; }
    });
  }

  @Post('login')
  async login(@Body() dto: LoginDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const ip = this.clientIp(req);
    const key = this.loginKey(ip, dto.email);
    this.rateLimit(key);
    let result;
    try {
      result = await this.auth.login(dto.email, dto.password, {
        ipAddress: ip,
        userAgent: req.headers['user-agent'],
        previousAccessTokens: this.cookieValues(req, 'access_token'),
        previousRefreshTokens: this.cookieValues(req, 'refresh_token'),
        rememberMe: dto.rememberMe ?? false,
      });
    } catch (error) {
      if (error instanceof UnauthorizedException) {
        this.recordFailedAttempt(key);
        await this.auth.recordFailedLoginAttempt({ ipAddress: ip, userAgent: req.headers['user-agent'] });
      } else {
        this.logger.error(JSON.stringify({
          event: 'auth.login.unexpected_failure',
          errorType: error instanceof Error ? error.name : 'Error',
          requestId: (req as Request & { requestId?: string }).requestId,
        }));
      }
      throw error;
    }
    this.clearFailedAttempts(key);
    if ('challengeToken' in result) {
      return { mfaRequired: true, challengeToken: result.challengeToken };
    }
    this.clearAuthCookies(res, req);
    this.setCookies(res, result.accessToken, result.refreshToken, dto.rememberMe ?? false);
    return {
      user: result.user,
      organization: result.organization,
      role: result.role,
      permissions: result.permissions,
      mustChangePassword: result.mustChangePassword,
    };
  }

  @Post('dev/clear-login-lockout')
  clearLocalDemoLoginLockout(@Body() dto: LocalLoginLockoutResetDto, @Req() req: Request) {
    // The existing limiter is deliberately IP-scoped (not email-scoped). Only
    // clear the caller's loopback IP bucket for the three allowlisted demo
    // identities, and only while the app is explicitly configured for the
    // isolated local demo database. Production always receives a not-found.
    if (process.env.NODE_ENV !== 'development' || process.env.ALLOW_PEOPLE_PILOT_DEMO_SEED !== 'YES') throw new NotFoundException();
    let databaseName = '';
    try { databaseName = new URL(process.env.DATABASE_URL ?? '').pathname.replace(/^\/+/, '').toLowerCase(); } catch { /* return not found below */ }
    if (decodeURIComponent(databaseName) !== 'hrm_demo_subscriptions') throw new NotFoundException();
    const remote = req.socket.remoteAddress?.toLowerCase() ?? '';
    if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(remote)) throw new ForbiddenException('This development-only action is loopback restricted.');
    const email = dto.email.trim().toLowerCase();
    if (!['enterprise2-admin@peoplepilot.local', 'enterprise2-hr@peoplepilot.local', 'enterprise2-employee@peoplepilot.local'].includes(email)) throw new NotFoundException();
    const ip = this.clientIp(req);
    const cleared = this.attempts.delete(this.loginKey(ip, email));
    return { cleared, scope: 'this loopback IP and allowlisted account only', account: email };
  }

  @Post('password/forgot')
  async requestPasswordReset(@Body() dto: PasswordResetRequestDto, @Req() req: Request) {
    this.consumeRateLimit(`password-reset-request:${this.clientIp(req)}`);
    await this.auth.requestPasswordReset(dto.email, { ipAddress: req.ip, userAgent: req.headers['user-agent'] });
    return { accepted: true, message: 'If an active account exists and email delivery is configured, a secure reset link will be sent shortly.' };
  }

  @Post('password/reset')
  async resetPassword(@Body() dto: PasswordResetDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    this.consumeRateLimit(`password-reset-complete:${this.clientIp(req)}`);
    const result = await this.auth.resetPassword(dto.token, dto.password, dto.confirmPassword, { ipAddress: req.ip, userAgent: req.headers['user-agent'] });
    this.clearAuthCookies(res, req);
    return result;
  }

  @Post('password/change-first-login')
  async changeFirstLoginPassword(@Body() dto: FirstLoginPasswordChangeDto, @Req() req: Request) {
    const cookieToken = this.parseCookie(req.headers.cookie, 'access_token');
    const authHeader = req.headers.authorization;
    const bearer = typeof authHeader === 'string' && authHeader.startsWith('Bearer ') ? authHeader.slice(7) : undefined;
    const token = cookieToken ?? bearer;
    if (!token) throw new UnauthorizedException('Unauthenticated');
    return this.auth.changeInitialPassword(token, dto.currentPassword, dto.password, dto.confirmPassword, { ipAddress: req.ip, userAgent: req.headers['user-agent'] });
  }

  @Post('activate')
  async activateOrganizationInvite(@Body() dto: ActivateOrganizationInviteDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    this.consumeRateLimit(`activate:${this.clientIp(req)}`);
    const result = await this.auth.activateOrganizationInvite(dto.token, dto.password, dto.confirmPassword, {
      ipAddress: this.clientIp(req),
      userAgent: req.headers['user-agent'],
    });
    this.setCookies(res, result.accessToken, result.refreshToken, false);
    return {
      activated: result.activated,
      user: result.user,
      organization: result.organization,
      role: result.role,
      permissions: result.permissions,
      mustChangePassword: result.mustChangePassword,
    };
  }

  @Post('demo-login')
  async demoLogin(
    @Body() dto: DemoLoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const ip = this.clientIp(req);
    const key = `demo-login:${ip}:${dto.role}`;
    this.rateLimit(key);
    let result;
    try {
      result = await this.auth.demoLogin(dto.role, {
        ipAddress: ip,
        userAgent: req.headers['user-agent'],
        previousRefreshToken: this.parseCookie(req.headers.cookie, 'refresh_token'),
      });
    } catch (error) {
      this.recordFailedAttempt(key);
      throw error;
    }
    this.clearFailedAttempts(key);
    this.clearAuthCookies(res, req);
    this.setCookies(res, result.accessToken, result.refreshToken);
    return {
      user: result.user,
      organization: result.organization,
      role: result.role,
      permissions: result.permissions,
    };
  }

  @Post('refresh')
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const refreshToken = this.parseCookie(req.headers.cookie, 'refresh_token');
    if (!refreshToken) throw new UnauthorizedException('Missing refresh token');
    const result = await this.auth.refresh(refreshToken);
    const rememberMe = this.parseCookie(req.headers.cookie, 'remember_me') === '1';
    const sameSite = this.cookieSameSite();
    res.cookie('access_token', result.accessToken, { ...this.cookieOptions('/', sameSite), ...(rememberMe ? { maxAge: 15 * 60 * 1000 } : {}) });
    res.cookie('refresh_token', result.refreshToken, { ...this.cookieOptions('/auth', sameSite), ...(rememberMe ? { maxAge: 7 * 24 * 60 * 60 * 1000 } : {}) });
    res.cookie('remember_me', rememberMe ? '1' : '0', { ...this.cookieOptions('/auth', sameSite), ...(rememberMe ? { maxAge: 7 * 24 * 60 * 60 * 1000 } : {}) });
    return { ok: true };
  }

  @Post('logout')
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const refreshTokens = this.cookieValues(req, 'refresh_token');
    const accessTokens = [...this.cookieValues(req, 'access_token'), ...(this.bearerToken(req) ? [this.bearerToken(req)!] : [])];
    for (const token of new Set(accessTokens)) await this.auth.logout(undefined, token);
    for (const token of new Set(refreshTokens)) await this.auth.logout(token);
    this.clearAuthCookies(res, req);
    return { ok: true };
  }

  @Get('me')
  async me(@Req() req: Request) {
    const token = this.parseCookie(req.headers.cookie, 'access_token');
    const authHeader = req.headers.authorization;
    const bearer = typeof authHeader === 'string' && authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
    const accessToken = token ?? bearer ?? undefined;
    if (!accessToken) throw new UnauthorizedException('Unauthenticated');
    const payload = this.auth.verifyAccessToken(accessToken);
    if (!payload) throw new UnauthorizedException('Invalid token');
    return this.auth.me(payload);
  }

  private parseCookie(cookieHeader: string | undefined, name: string): string | undefined {
    if (!cookieHeader) return undefined;
    const match = cookieHeader.split(';').map((c) => c.trim()).find((c) => c.startsWith(`${name}=`));
    return match ? decodeURIComponent(match.slice(name.length + 1)) : undefined;
  }

  private bearerToken(req: Request): string | undefined {
    const authorization = req.headers.authorization;
    return typeof authorization === 'string' && authorization.startsWith('Bearer ')
      ? authorization.slice(7)
      : undefined;
  }
}
