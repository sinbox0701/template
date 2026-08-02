import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';

import { ForbiddenException } from '@/common/exceptions';
import type { AccessPolicyProvider } from '@/lib/access-control';
import { AuthSubject } from '@/lib/access-control';
import { PolicyGuard } from '@/lib/access-control/policy.guard';

/**
 * PolicyGuard 단위 — Tier1 계약: default-deny(@Requires 필수), @Public 통과,
 * actor 매핑(AuthSubject→PolicyActor)·kind 유도(액션 영역) 후 provider.check 위임.
 */
interface MockProvider {
  check: jest.Mock;
}

function buildProvider(overrides: Partial<MockProvider> = {}): MockProvider {
  return { check: jest.fn().mockResolvedValue({ allowed: true, reason: 'granted' }), ...overrides };
}

const subject: AuthSubject = { id: 42, jti: 'j', teamId: 10, roleId: 1 };

function buildContext(options: { isPublic?: boolean; requires?: { action: string }; user?: AuthSubject }): {
  context: ExecutionContext;
  reflector: Reflector;
} {
  const reflector = {
    getAllAndOverride: jest.fn((key: string) =>
      key === 'access:requires' ? options.requires : key === 'isPublic' ? options.isPublic : undefined,
    ),
  } as unknown as Reflector;
  const context = {
    getType: () => 'http',
    getHandler: () => ({}),
    getClass: () => ({}),
    switchToHttp: () => ({ getRequest: () => ({ user: options.user }) }),
  } as unknown as ExecutionContext;
  return { context, reflector };
}

const buildGuard = (reflector: Reflector, provider: MockProvider) =>
  new PolicyGuard(reflector, provider as unknown as AccessPolicyProvider);

describe('PolicyGuard (statement Tier1)', () => {
  it('@Public 라우트는 판정 없이 통과한다', async () => {
    const provider = buildProvider();
    const { context, reflector } = buildContext({ isPublic: true });
    await expect(buildGuard(reflector, provider).canActivate(context)).resolves.toBe(true);
    expect(provider.check).not.toHaveBeenCalled();
  });

  it('default-deny — @Requires가 없으면 거부한다', async () => {
    const { context, reflector } = buildContext({ user: subject });
    await expect(buildGuard(reflector, buildProvider()).canActivate(context)).rejects.toThrow(ForbiddenException);
  });

  it('actor를 매핑하고 kind는 액션 영역에서 유도해 1차 판정한다', async () => {
    const provider = buildProvider();
    const { context, reflector } = buildContext({ requires: { action: 'project:read' }, user: subject });
    await expect(buildGuard(reflector, provider).canActivate(context)).resolves.toBe(true);
    expect(provider.check).toHaveBeenCalledWith({ userId: 42, teamId: 10, roleId: 1 }, 'project:read', 'res:project/*');
  });

  /**
   * 판정 kind는 **오직 액션 영역**에서 나온다 — 별도 kind 힌트를 받는 경로가 없다는 것이
   * `@Requires` 1인자화의 전제다(액션 영역 = 리소스 종류 불변식, action.codes.ts).
   */
  it('kind는 액션 영역에서 유도된다 — 부착 액션도 예외 없음 (user:attach_policy → res:user/*)', async () => {
    const provider = buildProvider();
    const { context, reflector } = buildContext({ requires: { action: 'user:attach_policy' }, user: subject });
    await buildGuard(reflector, provider).canActivate(context);
    expect(provider.check).toHaveBeenCalledWith(expect.anything(), 'user:attach_policy', 'res:user/*');
  });

  it('영역이 다르면 주소도 따라 바뀐다 (policy:manage → res:policy/*)', async () => {
    const provider = buildProvider();
    const { context, reflector } = buildContext({ requires: { action: 'policy:manage' }, user: subject });
    await buildGuard(reflector, provider).canActivate(context);
    expect(provider.check).toHaveBeenCalledWith(expect.anything(), 'policy:manage', 'res:policy/*');
  });

  it('판정 거부(allowed=false)면 403 — 전역 bypass는 없다', async () => {
    const provider = buildProvider({
      check: jest.fn().mockResolvedValue({ allowed: false, reason: 'no-ceiling' }),
    });
    const { context, reflector } = buildContext({ requires: { action: 'project:read' }, user: subject });
    await expect(buildGuard(reflector, provider).canActivate(context)).rejects.toThrow(ForbiddenException);
  });

  it('인증 주체가 없으면 거부한다', async () => {
    const { context, reflector } = buildContext({ requires: { action: 'project:read' } });
    await expect(buildGuard(reflector, buildProvider()).canActivate(context)).rejects.toThrow(ForbiddenException);
  });

  it('미배정 축(null)은 그대로 actor에 실린다 — 천장 관문에서 자연 거부되는 재료', async () => {
    const provider = buildProvider();
    const unassigned: AuthSubject = { id: 9, jti: 'j', teamId: null, roleId: null };
    const { context, reflector } = buildContext({ requires: { action: 'project:read' }, user: unassigned });
    await buildGuard(reflector, provider).canActivate(context);
    expect(provider.check).toHaveBeenCalledWith(
      { userId: 9, teamId: null, roleId: null },
      'project:read',
      'res:project/*',
    );
  });
});
