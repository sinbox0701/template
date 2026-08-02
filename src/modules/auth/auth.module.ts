import { Module } from '@nestjs/common';

import { AuthController } from './auth.controller';
import { AuthService } from './service/auth.service';
import { AuthCookieService } from './service/auth-cookie.service';
import { TokenService } from './service/token.service';
import { SESSION_REVOCATION_PORT } from './session-revocation.port';
import { RefreshTokenStore } from './store/refresh-token.store';
import { SessionEpochStore } from './store/session-epoch.store';

/**
 * 인증 모듈 (login/refresh/logout).
 *
 * `USER_CREDENTIAL_PORT`(자격 검증)·`SESSION_LEDGER_PORT`(세션 원장)는 identity 도메인이
 * 구현한다 — IdentityModule(global)이 export하므로 별도 import가 필요 없다
 * (역방향: identity가 AuthModule을 import해 `SESSION_REVOCATION_PORT`를 주입받는다).
 *
 * JwtModule(global)·ConfigModule(global)·RedisClient(@Global)에 의존하므로 별도 import 불필요.
 */
@Module({
  controllers: [AuthController],
  providers: [
    AuthService,
    TokenService,
    RefreshTokenStore,
    SessionEpochStore,
    AuthCookieService,
    // 사용자 단위 세션 무효화 포트 — identity 계정 상태 변경이 주입해 동기 호출한다(구체 service 비공개).
    { provide: SESSION_REVOCATION_PORT, useExisting: AuthService },
  ],
  // SessionEpochStore: 도메인이 권한 회수/추방 시 revokeAll로 사용자 세션을 무효화하는 훅.
  exports: [SESSION_REVOCATION_PORT, TokenService, SessionEpochStore],
})
export class AuthModule {}
