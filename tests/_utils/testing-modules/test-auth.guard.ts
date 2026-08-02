import { CanActivate, ExecutionContext } from '@nestjs/common';

import { AuthSubject } from '@/lib/access-control';

/**
 * E2E/통합 테스트용 인증 가드.
 *
 * 실제 JWT 검증을 건너뛰고 가짜 AuthSubject 를 `request.user` 에 주입해 인증(Tier0)을 항상
 * 통과시킨다. **Tier1(PolicyGuard)은 bypass되지 않는다** — statement 모델에는 전역 bypass가
 * 없으므로, 인가까지 통과해야 하는 테스트는 인메모리 정책 소스(전권 문서 부착 등)를 함께 구성한다.
 * AppModule 의 APP_GUARD(AuthGuard)를 override 하는 용도다.
 */
export class TestAuthGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<{ user?: AuthSubject }>();
    req.user = { id: 1, jti: 'test', teamId: 1, roleId: 1 };
    return true;
  }
}
