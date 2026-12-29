import { Body, Controller, Post, Get, Req, Res, UnauthorizedException } from '@nestjs/common';
import { IsString, MinLength, MaxLength, IsNotEmpty } from 'class-validator';
import type { Request } from 'express';
import { AuthService } from './auth.service';
import { Public } from './decorators/public.decorator';
import { JwtPayload } from './crypto';

class MfaCodeDto {
  @IsString() @IsNotEmpty() @MaxLength(32) code!: string;
}
class MfaChallengeDto extends MfaCodeDto {
  @IsString() @MinLength(32) @MaxLength(256) challengeToken!: string;
}

@Controller('auth/mfa')
export class MfaController {
  constructor(private readonly auth: AuthService) {}

  @Get('status')
  status(@Req() req: Request & { user?: JwtPayload }) {
    return this.auth.mfaStatus(req.user!.sub);
  }

  @Post('enroll')
  enroll(@Req() req: Request & { user?: JwtPayload }) {
    return this.auth.beginMfaEnrollment(req.user!.sub);
  }

  @Post('confirm')
  confirm(@Req() req: Request & { user?: JwtPayload }, @Body() dto: MfaCodeDto) {
    return this.auth.confirmMfaEnrollment(req.user!.sub, dto.code);
  }

  @Post('disable')
  disable(@Req() req: Request & { user?: JwtPayload }, @Body() dto: MfaCodeDto) {
    return this.auth.disableMfa(req.user!.sub, dto.code, req.user!.sid);
  }

  @Public()
  @Post('challenge')
  async challenge(@Req() req: Request, @Body() dto: MfaChallengeDto, @Res({ passthrough: true }) res: import('express').Response) {
    const cookieValues = (name: string) => (req.headers.cookie ?? '').split(';').map((item) => item.trim()).filter((item) => item.startsWith(`${name}=`)).map((item) => { const value = item.slice(name.length + 1); try { return decodeURIComponent(value); } catch { return value; } });
    const meta = { ipAddress: req.ip, userAgent: req.headers['user-agent'], previousAccessTokens: cookieValues('access_token'), previousRefreshTokens: cookieValues('refresh_token') };
    let result;
    try { result = await this.auth.verifyMfaChallenge(dto.challengeToken, dto.code, meta); }
    catch (error) {
      if (error instanceof UnauthorizedException) await this.auth.recordFailedLoginAttempt({ ipAddress: req.ip, userAgent: req.headers['user-agent'] });
      throw error;
    }
    const sameSite = (process.env.AUTH_COOKIE_SAME_SITE as 'lax' | 'strict' | 'none' | undefined) ?? 'lax';
    const cookieOptions = { httpOnly: true, secure: process.env.NODE_ENV === 'production' || sameSite === 'none', sameSite, path: '/' } as const;
    const maxAge = result.rememberMe ? 7 * 24 * 60 * 60 * 1000 : undefined;
    res.cookie('access_token', result.accessToken, { ...cookieOptions, ...(maxAge ? { maxAge } : {}) });
    res.cookie('refresh_token', result.refreshToken, { ...cookieOptions, path: '/auth', ...(maxAge ? { maxAge } : {}) });
    res.cookie('remember_me', result.rememberMe ? '1' : '0', { ...cookieOptions, path: '/auth', ...(maxAge ? { maxAge } : {}) });
    return { user: result.user, organization: result.organization, role: result.role, permissions: result.permissions, mustChangePassword: result.mustChangePassword };
  }
}
