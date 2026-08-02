import { CanActivate, ExecutionContext, Inject, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';

import { Request } from 'express';

import { IS_PUBLIC_KEY } from '@/common/decorators/auth-public.decorator';
import { ForbiddenException } from '@/common/exceptions';

import { ACCESS_POLICY_PROVIDER, AccessPolicyProvider } from './access-policy.provider';
import { AuthSubject } from './auth-subject.type';
import { PolicyActor } from './policy-actor.type';
import { REQUIRES_KEY, RequiresMetadata } from './requires.decorator';

/**
 * PolicyGuard (Tier1, statement 1차 판정) — AT 클레임의 판정 재료만으로 kind 단위 판정한다.
 *
 * AuthGuard(인증) 다음 순서로 APP_GUARD에 등록한다. 판정 순서:
 *  1. `@Public()`이면 통과.
 *  2. `@Requires`가 없으면 거부(default-deny).
 *  3. `check(actor, action, res:<kind>/*)` — 부여 관문 ∩ 천장 관문(evaluate).
 *
 * 전역 bypass는 없다 — 관리자 전권도 정책 부착(전권 statement + 관리 팀 천장)으로 표현된다.
 * 인스턴스 단위 판정(소유 조건)은 service의 2차가 실물 속성으로 본다(2-pass 계약).
 */
@Injectable()
export class PolicyGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Inject(ACCESS_POLICY_PROVIDER) private readonly policy: AccessPolicyProvider,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;

    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const meta = this.reflector.getAllAndOverride<RequiresMetadata | undefined>(REQUIRES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    // default-deny: 보호 라우트는 @Requires(또는 @Public)가 반드시 있어야 한다.
    if (!meta) {
      throw new ForbiddenException('이 라우트는 접근 권한 선언(@Requires)이 없어 거부되었습니다.');
    }

    const request = context.switchToHttp().getRequest<Request>();
    const user = request.user as AuthSubject | undefined;
    if (!user) {
      throw new ForbiddenException('인증 주체를 확인할 수 없습니다.');
    }

    const actor: PolicyActor = {
      userId: user.id,
      teamId: user.teamId ?? null,
      roleId: user.roleId ?? null,
    };
    // kind = 액션 영역. 레지스트리 불변식(ActionAreaIsResourceKind)이 등록된 종류임을 보장한다.
    const kind = meta.action.split(':')[0] as string;
    const result = await this.policy.check(actor, meta.action, `res:${kind}/*`);
    if (!result.allowed) {
      throw new ForbiddenException('해당 작업을 수행할 권한이 없습니다.');
    }

    return true;
  }
}
