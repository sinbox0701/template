import { Body, Controller, HttpCode, Post, Req, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';

import { Request, Response } from 'express';

import { ApiDataResponse, R } from '@/common/base/response';
import { Public } from '@/common/decorators/auth-public.decorator';

import { AUTH_COOKIE } from './auth.constants';
import { LoginRequest, LoginResponse } from './dto/login.dto';
import { AuthService, IssuedTokens } from './service/auth.service';
import { AuthCookieService } from './service/auth-cookie.service';
import { extractClientInfo } from './utils/client-info.util';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly cookies: AuthCookieService,
  ) {}

  /** 로그인. 성공 시 AT/RT를 httpOnly 쿠키로 내리고 인증 주체 요약을 반환한다. 세션 원장 기록 포함. */
  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } }) // brute-force 방어: 분당 5회
  @Post('login')
  @HttpCode(200)
  @ApiDataResponse(LoginResponse)
  async login(@Body() body: LoginRequest, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    // 클라이언트 정보(ip/UA)는 HTTP 계층에서만 수집한다 — service는 Request를 모른다.
    const issued = await this.authService.login(body, extractClientInfo(req));
    this.setCookies(res, issued);
    return R.data(LoginResponse.from(issued.identity));
  }

  /** Access Token 재발급. RT 쿠키를 검증·회전(rotation)하고 새 AT/RT를 내린다. */
  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } }) // RT 추측 방어: 분당 10회
  @Post('refresh')
  @HttpCode(200)
  @ApiDataResponse(LoginResponse)
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const issued = await this.authService.refresh(req.cookies?.[AUTH_COOKIE.REFRESH]);
    this.setCookies(res, issued);
    return R.data(LoginResponse.from(issued.identity));
  }

  /** 로그아웃. AT를 blocklist에 등록하고 RT family를 폐기, 원장을 마감하고 쿠키를 제거한다. (멱등) */
  @Public()
  @Post('logout')
  @HttpCode(200)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.authService.logout(req.cookies?.[AUTH_COOKIE.ACCESS], req.cookies?.[AUTH_COOKIE.REFRESH]);
    this.cookies.clearAuthCookies(res);
    return R.empty();
  }

  private setCookies(res: Response, issued: IssuedTokens): void {
    this.cookies.setAuthCookies(res, issued.accessToken, issued.refreshToken);
  }
}
