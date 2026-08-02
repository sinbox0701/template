import { silenceFrameworkLogger } from '@test-utils/helpers/logger-test.helper';

import { PolicyActor, StatementAccessPolicyProvider } from '@/lib/access-control';
import { SessionDeviceType, SessionRevokeReason } from '@/modules/auth/session-ledger.port';
import { SessionRevocationPort } from '@/modules/auth/session-revocation.port';
import { UserSession } from '@/modules/identity/entity/user-session.entity';
import { UserRepository } from '@/modules/identity/repository/user.repository';
import { UserSessionRepository } from '@/modules/identity/repository/user-session.repository';
import { UserSessionService } from '@/modules/identity/service/user-session.service';

/**
 * 세션 관리 서비스 분기 단위 — 404/409, 2차 판정(소유 계정 대조), 강제 로그아웃의
 * 순서(Redis 먼저)와 fail-closed. 쿼리(활성 필터·정렬)·원장 반영은 통합 스펙 소관.
 */
interface Mocks {
  repo: { findById: jest.Mock; findActiveByUser: jest.Mock; save: jest.Mock };
  userRepo: { findById: jest.Mock };
  provider: { check: jest.Mock };
  revocation: { revokeSession: jest.Mock };
}

const actor: PolicyActor = { userId: 9, teamId: 20, roleId: 2 };

function buildMocks(): Mocks {
  return {
    repo: { findById: jest.fn(), findActiveByUser: jest.fn().mockResolvedValue([]), save: jest.fn() },
    userRepo: { findById: jest.fn().mockResolvedValue({ id: 42, team: { id: 10 } }) },
    provider: { check: jest.fn().mockResolvedValue({ allowed: true, reason: 'granted' }) },
    revocation: { revokeSession: jest.fn().mockResolvedValue(undefined) },
  };
}

const buildService = (mocks: Mocks) =>
  new UserSessionService(
    mocks.repo as unknown as UserSessionRepository,
    mocks.userRepo as unknown as UserRepository,
    mocks.provider as unknown as StatementAccessPolicyProvider,
    mocks.revocation as unknown as SessionRevocationPort,
  );

function fakeSession(overrides: Partial<Record<string, unknown>> = {}): UserSession {
  return {
    id: 7,
    user: { id: 42 },
    familyId: 'fam-1',
    accessJti: 'jti-1',
    deviceInfo: SessionDeviceType.PC,
    ip: '10.0.0.7',
    userAgent: 'jest',
    issuedAt: new Date('2026-08-01T00:00:00Z'),
    lastUsedAt: new Date('2026-08-01T01:00:00Z'),
    expiresAt: new Date('2026-08-08T00:00:00Z'),
    revokedAt: null,
    revoke: jest.fn(),
    ...overrides,
  } as unknown as UserSession;
}

// 의도된 거부·실패 주입 스펙 — 서비스가 남기는 warn/error 는 정상 동작이다.
silenceFrameworkLogger();

describe('UserSessionService — 기기별 강제 로그아웃', () => {
  it('없는 세션은 404, 이미 무효화된 세션은 409', async () => {
    const missing = buildMocks();
    missing.repo.findById.mockResolvedValue(null);
    await expect(buildService(missing).revokeSession(actor, 7)).rejects.toMatchObject({
      response: { error: { code: '404_SESSION_NOT_FOUND' } },
    });

    const already = buildMocks();
    already.repo.findById.mockResolvedValue(fakeSession({ revokedAt: new Date() }));
    await expect(buildService(already).revokeSession(actor, 7)).rejects.toMatchObject({
      response: { error: { code: '409_SESSION_ALREADY_REVOKED' } },
    });
    expect(already.revocation.revokeSession).not.toHaveBeenCalled();
  });

  it('Redis 축(RT 폐기+AT blocklist) 성공 후 원장을 revoked_session으로 마감한다', async () => {
    const mocks = buildMocks();
    const session = fakeSession();
    mocks.repo.findById.mockResolvedValue(session);

    await buildService(mocks).revokeSession(actor, 7);

    expect(mocks.revocation.revokeSession).toHaveBeenCalledWith(42, 'fam-1', 'jti-1');
    expect(session.revoke).toHaveBeenCalledWith(SessionRevokeReason.REVOKED_SESSION, expect.any(Date));
    expect(mocks.repo.save).toHaveBeenCalledWith(session);
  });

  it('accessJti가 없는 과거 세션은 null로 넘긴다 (RT 폐기만 — AT는 만료 대기)', async () => {
    const mocks = buildMocks();
    mocks.repo.findById.mockResolvedValue(fakeSession({ accessJti: undefined }));

    await buildService(mocks).revokeSession(actor, 7);

    expect(mocks.revocation.revokeSession).toHaveBeenCalledWith(42, 'fam-1', null);
  });

  it('Redis 축 실패는 전파되고 원장은 마감되지 않는다 (fail-closed — 재시도 가능)', async () => {
    const mocks = buildMocks();
    const session = fakeSession();
    mocks.repo.findById.mockResolvedValue(session);
    mocks.revocation.revokeSession.mockRejectedValue(new Error('redis down'));

    await expect(buildService(mocks).revokeSession(actor, 7)).rejects.toThrow('redis down');
    expect(session.revoke).not.toHaveBeenCalled();
    expect(mocks.repo.save).not.toHaveBeenCalled();
  });

  it('2차 판정 — 세션 소유 계정의 실물 속성(target)으로 확정 대조한다', async () => {
    const mocks = buildMocks();
    mocks.repo.findById.mockResolvedValue(fakeSession());

    await buildService(mocks).revokeSession(actor, 7);

    expect(mocks.provider.check).toHaveBeenCalledWith(actor, 'user:manage', 'res:user/42', {
      target: { teamId: 10, userId: 42 },
    });
  });

  it('2차 판정 거부(조건부 위임 불일치)는 403 — Redis 축은 호출되지 않는다', async () => {
    const mocks = buildMocks();
    mocks.repo.findById.mockResolvedValue(fakeSession());
    mocks.provider.check.mockResolvedValue({ allowed: false, reason: 'no-grant' });

    await expect(buildService(mocks).revokeSession(actor, 7)).rejects.toMatchObject({
      response: { error: { code: '403_SESSION_ACCESS_DENIED' } },
    });
    expect(mocks.revocation.revokeSession).not.toHaveBeenCalled();
  });

  it('소유 계정 소멸(soft-delete) 시 세션도 404 — 다른 계정 API와 동일 응답', async () => {
    const mocks = buildMocks();
    mocks.repo.findById.mockResolvedValue(fakeSession());
    mocks.userRepo.findById.mockResolvedValue(null);

    await expect(buildService(mocks).revokeSession(actor, 7)).rejects.toMatchObject({
      response: { error: { code: '404_SESSION_NOT_FOUND' } },
    });
  });

  it('getActiveSessions — 대상 계정 기준 2차 판정 후 목록을 반환한다', async () => {
    const mocks = buildMocks();

    await buildService(mocks).getActiveSessions(actor, 42);

    expect(mocks.provider.check).toHaveBeenCalledWith(actor, 'user:read', 'res:user/42', {
      target: { teamId: 10, userId: 42 },
    });
    expect(mocks.repo.findActiveByUser).toHaveBeenCalledWith(42);
  });
});
