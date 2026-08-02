import { Controller, Get, HttpCode, Param, Post } from '@nestjs/common';

import { ApiDataResponse, ApiListResponse, R } from '@/common/base/response';
import { AuthSubject, CurrentUser, Requires, toPolicyActor } from '@/lib/access-control';

import { UserSessionData } from '../dto/get-user-session.dto';
import { UserSessionService } from '../service/user-session.service';

/**
 * 세션 관리 API — 세팅 화면용. 조회는 `/users/:id/sessions`(중첩 1단계),
 * 강제 로그아웃은 세션 id가 전역 유일하므로 평탄화(`/sessions/:id/revoke` — 중첩+액션 조합 회피).
 *
 * 액션 코드는 ``user:read`/`user:manage`` 재사용 — 세션은 독립 리소스가 아니라 **계정의 하위 사실**이라
 * 계정 관리 권한과 분리할 운영 시나리오가 없다(분리가 필요해지면 append-only로 ``user:*`` 추가).
 * Tier1은 kind 게이트일 뿐 — 인스턴스 판정(소유 계정 대조)은 service 2차가 한다.
 */
@Controller()
export class UserSessionController {
  constructor(private readonly service: UserSessionService) {}

  /** 계정의 활성 세션 목록 — 무효화·만료분 제외, 최근 사용 순. */
  @Requires('user:read')
  @Get('users/:id/sessions')
  @ApiListResponse(UserSessionData)
  async getList(@CurrentUser() subject: AuthSubject, @Param('id') id: number) {
    return R.list(await this.service.getActiveSessions(toPolicyActor(subject), id));
  }

  /** 기기별 강제 로그아웃 — RT 폐기 + 현재 AT 즉시 차단(blocklist), 원장 마감. (상태전이 200) */
  @Requires('user:manage')
  @Post('sessions/:id/revoke')
  @HttpCode(200)
  @ApiDataResponse(UserSessionData)
  async revoke(@CurrentUser() subject: AuthSubject, @Param('id') id: number) {
    return R.data(await this.service.revokeSession(toPolicyActor(subject), id));
  }
}
