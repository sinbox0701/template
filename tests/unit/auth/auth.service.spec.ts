import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';

import { silenceFrameworkLogger } from '@test-utils/helpers/logger-test.helper';
import { createHash } from 'crypto';

import { RedisClient } from '@/lib/redis/redis.client';
import { AUTH_EXCEPTIONS } from '@/modules/auth/exception/auth.exception';
import { AuthService } from '@/modules/auth/service/auth.service';
import { TokenService } from '@/modules/auth/service/token.service';
import { SessionDeviceType, SessionLedgerPort, SessionRevokeReason } from '@/modules/auth/session-ledger.port';
import { RefreshTokenStore } from '@/modules/auth/store/refresh-token.store';
import { SessionEpochStore } from '@/modules/auth/store/session-epoch.store';
import { AuthIdentity, UserCredentialPort } from '@/modules/auth/user-credential.port';

const client = { ip: '127.0.0.1', userAgent: 'jest', deviceInfo: SessionDeviceType.PC };

const identity: AuthIdentity = {
  id: 42,
  teamId: 2,
  roleId: 3,
};

function build(redisOverrides: Partial<Record<string, jest.Mock>> = {}, options: { failClosed?: boolean } = {}) {
  const users = { validateCredentials: jest.fn(), getIdentity: jest.fn() };
  const token = {
    signAccessToken: jest.fn().mockResolvedValue({ token: 'at', jti: 'j1' }),
    signRefreshToken: jest.fn().mockResolvedValue('rt'),
    verifyRefreshToken: jest.fn().mockResolvedValue({ sub: 42, family: 'f1', jti: 'r1' }),
    verifyAccessToken: jest.fn().mockResolvedValue({ sub: 42, jti: 'j1' }),
  };
  const refreshStore = {
    issue: jest.fn().mockResolvedValue({ family: 'f1', jti: 'r1' }),
    rotate: jest.fn().mockResolvedValue('r2'),
    revoke: jest.fn().mockResolvedValue(undefined),
    revokeAllFamilies: jest.fn().mockResolvedValue(undefined),
  };
  const eventEmitter = { emit: jest.fn() };
  const sessionLedger = {
    recordLogin: jest.fn().mockResolvedValue(undefined),
    touchRotation: jest.fn().mockResolvedValue(undefined),
    closeFamily: jest.fn().mockResolvedValue(undefined),
    closeAllForUser: jest.fn().mockResolvedValue(0),
  };
  const sessionEpoch = { current: jest.fn().mockResolvedValue(0), revokeAll: jest.fn().mockResolvedValue(1) };
  const redis = {
    safeGet: jest.fn().mockResolvedValue(null),
    safeIncr: jest.fn().mockResolvedValue(1),
    safeExpire: jest.fn().mockResolvedValue(undefined),
    safeDel: jest.fn().mockResolvedValue(undefined),
    set: jest.fn().mockResolvedValue(undefined),
    ...redisOverrides,
  };
  const config = {
    // fail-closed 토글 조회(`auth.blocklistFailClosed`) — 기본은 fail-open.
    get: jest.fn(() => options.failClosed ?? false),
    getOrThrow: jest.fn((key: string) => {
      if (key === 'auth.maxLoginAttempts') return 5;
      if (key === 'auth.refreshExpiresIn') return '7d';
      if (key === 'auth.jwtExpiresIn') return '15m';
      return 30;
    }),
  };
  const service = new AuthService(
    users as unknown as UserCredentialPort,
    token as unknown as TokenService,
    refreshStore as unknown as RefreshTokenStore,
    sessionEpoch as unknown as SessionEpochStore,
    redis as unknown as RedisClient,
    config as unknown as ConfigService,
    sessionLedger as unknown as SessionLedgerPort,
    eventEmitter as unknown as EventEmitter2,
  );
  return { service, users, token, refreshStore, sessionEpoch, redis, config, sessionLedger, eventEmitter };
}

// 실패 주입 스펙 — 서비스가 남기는 error/warn 은 정상 동작이라 출력만 침묵시킨다(파일 전역).
silenceFrameworkLogger();

describe('AuthService.login — 계정 lockout', () => {
  it('누적 실패가 임계(max)에 도달하면 자격 검증 전에 ACCOUNT_LOCKED로 막는다', async () => {
    const { service, users, redis } = build({ safeGet: jest.fn().mockResolvedValue('5') });

    await expect(service.login({ email: 'a@b.com', password: 'password' }, client)).rejects.toMatchObject({
      message: expect.any(String),
    });
    // 잠긴 상태면 자격 검증을 시도하지 않는다.
    expect(users.validateCredentials).not.toHaveBeenCalled();
    expect(redis.safeGet).toHaveBeenCalledWith('login:fail:a@b.com');
  });

  it('자격 실패 시 실패 카운터를 올리고(첫 실패엔 TTL) INVALID_CREDENTIALS를 던진다', async () => {
    const { service, users, redis } = build();
    users.validateCredentials.mockResolvedValue(null);

    await expect(service.login({ email: 'A@B.com ', password: 'password' }, client)).rejects.toMatchObject({
      message: expect.any(String),
    });
    // email은 정규화(trim+lowercase)되어 키로 쓰인다.
    expect(redis.safeIncr).toHaveBeenCalledWith('login:fail:a@b.com');
    expect(redis.safeExpire).toHaveBeenCalledWith('login:fail:a@b.com', 30 * 60); // lockDurationMinutes*60
  });

  it('로그인 성공 시 실패 카운터를 초기화하고 토큰을 발급한다', async () => {
    const { service, users, redis, token } = build();
    users.validateCredentials.mockResolvedValue(identity);

    const issued = await service.login({ email: 'a@b.com', password: 'password' }, client);

    expect(redis.safeDel).toHaveBeenCalledWith('login:fail:a@b.com');
    expect(token.signAccessToken).toHaveBeenCalled();
    expect(issued.accessToken).toBe('at');
  });
});

describe('AuthService — 세션 epoch 무효화', () => {
  it('로그인 시 현재 epoch를 조회해 AT 발급에 싣는다', async () => {
    const { service, users, sessionEpoch, token } = build();
    users.validateCredentials.mockResolvedValue(identity);
    sessionEpoch.current.mockResolvedValue(7);

    await service.login({ email: 'a@b.com', password: 'password' }, client);

    expect(sessionEpoch.current).toHaveBeenCalledWith(identity.id);
    expect(token.signAccessToken).toHaveBeenCalledWith(identity, 7); // epoch가 토큰 서명에 전달된다
  });

  it('revokeAllSessions는 epoch를 올리고(기존 AT 무효) RT family도 폐기한다(refresh 우회 차단)', async () => {
    const { service, sessionEpoch, refreshStore } = build();

    await service.revokeAllSessions(42);

    expect(sessionEpoch.revokeAll).toHaveBeenCalledWith(42);
    expect(refreshStore.revokeAllFamilies).toHaveBeenCalledWith(42);
  });
});

describe('AuthService — 세션 원장 기록', () => {
  const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

  it('로그인 성공 시 원장에 기록한다 — RT는 sha256 해시만(원문 금지), 클라이언트 정보 포함', async () => {
    const { service, users, sessionLedger } = build();
    users.validateCredentials.mockResolvedValue(identity);

    await service.login({ email: 'a@b.com', password: 'password' }, client);

    expect(sessionLedger.recordLogin).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: identity.id,
        familyId: 'f1',
        tokenHash: sha256('rt'),
        accessJti: 'j1',
        ip: client.ip,
        userAgent: client.userAgent,
        deviceInfo: client.deviceInfo,
        issuedAt: expect.any(Date),
        expiresAt: expect.any(Date),
      }),
    );
    const entry = sessionLedger.recordLogin.mock.calls[0]![0] as { tokenHash: string; issuedAt: Date; expiresAt: Date };
    expect(entry.tokenHash).not.toBe('rt'); // 원문이 경계를 넘지 않는다
    // 만료 = 발급 + refreshExpiresIn(7d)
    expect(entry.expiresAt.getTime() - entry.issuedAt.getTime()).toBe(7 * 24 * 3600 * 1000);
  });

  it('원장 기록 실패 시 발급한 RT family를 되물리고 실패를 전파한다 — 고아 세션 방지', async () => {
    const { service, users, sessionLedger, refreshStore } = build();
    users.validateCredentials.mockResolvedValue(identity);
    sessionLedger.recordLogin.mockRejectedValue(new Error('db down'));

    await expect(service.login({ email: 'a@b.com', password: 'password' }, client)).rejects.toThrow('db down');
    expect(refreshStore.revoke).toHaveBeenCalledWith(identity.id, 'f1');
  });

  it('보상(revoke)까지 실패해도 원본(원장 실패)이 전파된다 — 보상 실패가 원본을 덮지 않는다', async () => {
    const { service, users, sessionLedger, refreshStore } = build();
    users.validateCredentials.mockResolvedValue(identity);
    sessionLedger.recordLogin.mockRejectedValue(new Error('db down'));
    refreshStore.revoke.mockRejectedValue(new Error('redis down'));

    await expect(service.login({ email: 'a@b.com', password: 'password' }, client)).rejects.toThrow('db down');
  });

  it('자격 실패 로그인은 원장에 기록하지 않는다 — 실패 이력은 감사로그 소유(이벤트 발행)', async () => {
    const { service, users, sessionLedger } = build();
    users.validateCredentials.mockResolvedValue(null);

    await expect(service.login({ email: 'a@b.com', password: 'password' }, client)).rejects.toMatchObject({
      message: expect.any(String),
    });
    expect(sessionLedger.recordLogin).not.toHaveBeenCalled();
  });

  it('refresh(rotation) 성공 시 원장의 해시·만료를 회전된 RT 기준으로 갱신한다', async () => {
    const { service, users, token, sessionLedger } = build();
    users.getIdentity.mockResolvedValue(identity);
    token.signRefreshToken.mockResolvedValue('rt-rotated');

    await service.refresh('rt-old');

    expect(sessionLedger.touchRotation).toHaveBeenCalledWith(
      'f1',
      sha256('rt-rotated'),
      expect.any(Date),
      expect.any(Date),
      'j1', // 회전 후 새 AT jti — 기기별 강제 로그아웃 대상 최신화
    );
  });

  it('refresh — 원장 갱신 실패는 발급을 막지 않는다(fail-open) — Redis rotation이 이미 확정된 뒤라 전파 시 재사용 탐지로 family가 폐기된다', async () => {
    const { service, users, sessionLedger } = build();
    users.getIdentity.mockResolvedValue(identity);
    sessionLedger.touchRotation.mockRejectedValue(new Error('db down'));

    const issued = await service.refresh('rt-old');
    expect(issued.accessToken).toBe('at');
  });
});

describe('AuthService.logout — 세션 원장 마감', () => {
  it('RT가 유효하면 family 폐기 + 원장을 logout 사유로 마감한다 (AT는 blocklist)', async () => {
    const { service, refreshStore, sessionLedger, redis } = build();

    await service.logout('at', 'rt');

    expect(redis.set).toHaveBeenCalledWith('blocked:j1', '1', 'EX', 900); // 15m — parseDurationToSeconds 회귀 방지
    expect(refreshStore.revoke).toHaveBeenCalledWith(42, 'f1');
    expect(sessionLedger.closeFamily).toHaveBeenCalledWith('f1', SessionRevokeReason.LOGOUT, expect.any(Date));
  });

  it('원장 마감 실패는 로그아웃을 막지 않는다 (fail-open — 멱등 계약)', async () => {
    const { service, sessionLedger } = build();
    sessionLedger.closeFamily.mockRejectedValue(new Error('db down'));

    await expect(service.logout(undefined, 'rt')).resolves.toBeUndefined();
  });

  it('무효 RT면 폐기·마감 없이 조용히 통과한다 (멱등)', async () => {
    const { service, token, refreshStore, sessionLedger } = build();
    token.verifyRefreshToken.mockRejectedValue(new Error('invalid'));

    await expect(service.logout(undefined, 'bad-rt')).resolves.toBeUndefined();
    expect(refreshStore.revoke).not.toHaveBeenCalled();
    expect(sessionLedger.closeFamily).not.toHaveBeenCalled();
  });
});

describe('AuthService — 무효화 배선 원장 마감', () => {
  it('revokeAllSessions는 epoch·RT 폐기에 더해 원장을 revoked_user로 일괄 마감한다', async () => {
    const { service, sessionEpoch, refreshStore, sessionLedger } = build();

    await service.revokeAllSessions(42);

    expect(sessionEpoch.revokeAll).toHaveBeenCalledWith(42);
    expect(refreshStore.revokeAllFamilies).toHaveBeenCalledWith(42);
    expect(sessionLedger.closeAllForUser).toHaveBeenCalledWith(42, SessionRevokeReason.REVOKED_USER, expect.any(Date));
  });

  it('원장 일괄 마감 실패는 무효화를 막지 않는다 (fail-open — 본체는 epoch·RT)', async () => {
    const { service, sessionLedger } = build();
    sessionLedger.closeAllForUser.mockRejectedValue(new Error('db down'));

    await expect(service.revokeAllSessions(42)).resolves.toBeUndefined();
  });

  it('refresh — 재사용 탐지 시 원장을 reuse_detected(탈취 의심)로 마감하고 예외를 전파한다', async () => {
    const { service, refreshStore, sessionLedger } = build();
    refreshStore.rotate.mockRejectedValue(AUTH_EXCEPTIONS.REFRESH_TOKEN_REUSED());

    await expect(service.refresh('rt-old')).rejects.toMatchObject({
      response: { error: { code: expect.stringContaining('REFRESH_TOKEN_REUSED') } },
    });
    expect(sessionLedger.closeFamily).toHaveBeenCalledWith('f1', SessionRevokeReason.REUSE_DETECTED, expect.any(Date));
  });

  it('refresh — 단순 무효 RT(rotate invalid)는 원장을 마감하지 않는다', async () => {
    const { service, refreshStore, sessionLedger } = build();
    refreshStore.rotate.mockRejectedValue(AUTH_EXCEPTIONS.INVALID_REFRESH_TOKEN());

    await expect(service.refresh('rt-old')).rejects.toMatchObject({
      response: { error: { code: expect.stringContaining('INVALID_REFRESH_TOKEN') } },
    });
    expect(sessionLedger.closeFamily).not.toHaveBeenCalled();
  });

  it('refresh — identity 소멸 시 family 폐기 + 원장을 revoked_user로 마감한다', async () => {
    const { service, users, refreshStore, sessionLedger } = build();
    users.getIdentity.mockResolvedValue(null);

    await expect(service.refresh('rt-old')).rejects.toMatchObject({
      response: { error: { code: expect.stringContaining('INVALID_REFRESH_TOKEN') } },
    });
    expect(refreshStore.revoke).toHaveBeenCalledWith(42, 'f1');
    expect(sessionLedger.closeFamily).toHaveBeenCalledWith('f1', SessionRevokeReason.REVOKED_USER, expect.any(Date));
  });
});

describe('AuthService.revokeSession — 기기별 무효화', () => {
  it('RT family를 폐기하고 현재 AT jti를 blocklist에 올린다 (TTL=AT 만료)', async () => {
    const { service, refreshStore, redis } = build();

    await service.revokeSession(42, 'f1', 'jti-device');

    expect(refreshStore.revoke).toHaveBeenCalledWith(42, 'f1');
    expect(redis.set).toHaveBeenCalledWith('blocked:jti-device', '1', 'EX', 900);
  });

  it('accessJti가 null(도입 전 세션)이면 blocklist는 생략한다 — RT 폐기만', async () => {
    const { service, refreshStore, redis } = build();

    await service.revokeSession(42, 'f1', null);

    expect(refreshStore.revoke).toHaveBeenCalledWith(42, 'f1');
    expect(redis.set).not.toHaveBeenCalled();
  });

  it('fail-closed 계약 — RT 폐기 실패(Redis 장애)는 삼키지 않고 전파한다 (보안 액션)', async () => {
    const { service, refreshStore } = build();
    refreshStore.revoke.mockRejectedValue(new Error('redis down'));

    await expect(service.revokeSession(42, 'f1', 'jti-device')).rejects.toThrow('redis down');
  });
});

describe('AuthService.revokeAllSessions — 무효화 미적용 처리', () => {
  it('fail-open(기본) — Redis 미적용이어도 흐름을 막지 않는다(error 로그로만 표면화)', async () => {
    const { service, sessionEpoch } = build();
    sessionEpoch.revokeAll.mockResolvedValue(-1);

    await expect(service.revokeAllSessions(42)).resolves.toBeUndefined();
  });

  it('fail-closed — 미적용을 성공으로 보고하지 않고 503으로 전파한다 (무효화 유실 방지)', async () => {
    const { service, sessionEpoch } = build({}, { failClosed: true });
    sessionEpoch.revokeAll.mockResolvedValue(-1);

    await expect(service.revokeAllSessions(42)).rejects.toMatchObject({
      response: { error: { code: expect.stringContaining('SESSION_REVOCATION_FAILED') } },
    });
  });

  it('fail-closed에서도 best-effort 단계(RT 폐기·원장 마감)는 던지기 전에 전부 수행된다 — 실패 순서 논증', async () => {
    const { service, sessionEpoch, refreshStore, sessionLedger } = build({}, { failClosed: true });
    sessionEpoch.revokeAll.mockResolvedValue(-1);

    await expect(service.revokeAllSessions(42)).rejects.toMatchObject({
      response: { error: { code: expect.stringContaining('SESSION_REVOCATION_FAILED') } },
    });
    // 앞에서 던졌다면 Redis 장애와 무관한 Postgres 원장 마감까지 유실된다 — 마친 뒤 던져야 한다.
    expect(refreshStore.revokeAllFamilies).toHaveBeenCalledWith(42);
    expect(sessionLedger.closeAllForUser).toHaveBeenCalledWith(42, SessionRevokeReason.REVOKED_USER, expect.any(Date));
  });
});
