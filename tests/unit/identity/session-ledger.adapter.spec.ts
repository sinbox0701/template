import { silenceFrameworkLogger } from '@test-utils/helpers/logger-test.helper';

import { SessionDeviceType, SessionRevokeReason } from '@/modules/auth/session-ledger.port';
import { UserSession } from '@/modules/identity/entity/user-session.entity';
import { UserSessionRepository } from '@/modules/identity/repository/user-session.repository';
import { SessionLedgerAdapter } from '@/modules/identity/service/session-ledger.adapter';

/**
 * 원장 어댑터 계약 단위 — "판정은 Redis, 원장은 감사"의 관대 처리 규칙:
 * 무행(원장 도입 전 발급분)은 기록만 남기고 통과, 기마감 행은 멱등 스킵(최초 사유 보존).
 */
interface Mocks {
  repo: {
    findByFamilyId: jest.Mock;
    save: jest.Mock;
    closeAllForUser: jest.Mock;
    getEntityManager: jest.Mock;
  };
}

function buildMocks(): Mocks {
  return {
    repo: {
      findByFamilyId: jest.fn().mockResolvedValue(null),
      save: jest.fn(),
      closeAllForUser: jest.fn().mockResolvedValue(0),
      getEntityManager: jest.fn().mockReturnValue({ getReference: jest.fn().mockReturnValue({ id: 42 }) }),
    },
  };
}

const buildAdapter = (mocks: Mocks) => new SessionLedgerAdapter(mocks.repo as unknown as UserSessionRepository);

// 무행 경고(warn)는 정상 동작 — 출력만 침묵시킨다.
silenceFrameworkLogger();

describe('SessionLedgerAdapter', () => {
  it('recordLogin — 로드 없이 참조(getReference)로 소유 계정을 물고 INSERT한다', async () => {
    const mocks = buildMocks();
    await buildAdapter(mocks).recordLogin({
      userId: 42,
      familyId: 'fam-1',
      tokenHash: 'hash',
      accessJti: 'jti-1',
      deviceInfo: SessionDeviceType.PC,
      ip: '10.0.0.7',
      userAgent: 'jest',
      issuedAt: new Date(),
      expiresAt: new Date(Date.now() + 1000),
    });

    expect(mocks.repo.save).toHaveBeenCalledWith(expect.objectContaining({ familyId: 'fam-1', tokenHash: 'hash' }));
  });

  it('touchRotation — 무행(원장 도입 전 발급분)은 기록만 남기고 통과한다 (판정 요소 아님)', async () => {
    const mocks = buildMocks();
    await expect(
      buildAdapter(mocks).touchRotation('fam-x', 'hash', new Date(), new Date(), 'jti-2'),
    ).resolves.toBeUndefined();
    expect(mocks.repo.save).not.toHaveBeenCalled();
  });

  it('touchRotation — 행이 있으면 해시·만료·최근 사용·AT jti를 갱신한다', async () => {
    const mocks = buildMocks();
    const session = { rotate: jest.fn() } as unknown as UserSession;
    mocks.repo.findByFamilyId.mockResolvedValue(session);

    const expiresAt = new Date();
    const usedAt = new Date();
    await buildAdapter(mocks).touchRotation('fam-1', 'new-hash', expiresAt, usedAt, 'jti-2');

    expect((session as unknown as { rotate: jest.Mock }).rotate).toHaveBeenCalledWith(
      'new-hash',
      expiresAt,
      usedAt,
      'jti-2',
    );
    expect(mocks.repo.save).toHaveBeenCalledWith(session);
  });

  it('closeFamily — 이미 마감된 행은 멱등 스킵한다 (최초 사유 보존)', async () => {
    const mocks = buildMocks();
    const session = { revokedAt: new Date(), revoke: jest.fn() } as unknown as UserSession;
    mocks.repo.findByFamilyId.mockResolvedValue(session);

    await buildAdapter(mocks).closeFamily('fam-1', SessionRevokeReason.LOGOUT, new Date());

    expect((session as unknown as { revoke: jest.Mock }).revoke).not.toHaveBeenCalled();
    expect(mocks.repo.save).not.toHaveBeenCalled();
  });

  it('closeFamily — 활성 행은 사유·시각으로 마감한다', async () => {
    const mocks = buildMocks();
    const session = { revokedAt: null, revoke: jest.fn() } as unknown as UserSession;
    mocks.repo.findByFamilyId.mockResolvedValue(session);

    const at = new Date();
    await buildAdapter(mocks).closeFamily('fam-1', SessionRevokeReason.REUSE_DETECTED, at);

    expect((session as unknown as { revoke: jest.Mock }).revoke).toHaveBeenCalledWith(
      SessionRevokeReason.REUSE_DETECTED,
      at,
    );
    expect(mocks.repo.save).toHaveBeenCalledWith(session);
  });

  it('closeAllForUser — 일괄 마감 건수를 그대로 반환한다', async () => {
    const mocks = buildMocks();
    mocks.repo.closeAllForUser.mockResolvedValue(3);

    const closed = await buildAdapter(mocks).closeAllForUser(42, SessionRevokeReason.REVOKED_USER, new Date());

    expect(closed).toBe(3);
    expect(mocks.repo.closeAllForUser).toHaveBeenCalledWith(42, SessionRevokeReason.REVOKED_USER, expect.any(Date));
  });
});
