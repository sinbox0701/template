import { silenceFrameworkLogger } from '@test-utils/helpers/logger-test.helper';

import type { RedisClient } from '@/lib/redis/redis.client';
import { PolicyCacheVersionStore } from '@/modules/identity/access/policy-cache-version.store';

interface MockRedis {
  safeIncr: jest.Mock;
  safeGet: jest.Mock;
}

function buildMockRedis(overrides: Partial<MockRedis> = {}): MockRedis {
  return { safeIncr: jest.fn().mockResolvedValue(1), safeGet: jest.fn().mockResolvedValue(null), ...overrides };
}

const buildStore = (redis: MockRedis) => new PolicyCacheVersionStore(redis as unknown as RedisClient);

// Redis 장애 fail-open 주입 스펙 — warn 은 정상 동작이다.
silenceFrameworkLogger();

describe('PolicyCacheVersionStore', () => {
  it('invalidate — 공유 키를 INCR한다 (전 인스턴스 다음 조회에서 재로드)', async () => {
    const redis = buildMockRedis({ safeIncr: jest.fn().mockResolvedValue(3) });
    await buildStore(redis).invalidate();
    expect(redis.safeIncr).toHaveBeenCalledWith('identity:policy:version');
  });

  it('invalidate — Redis 장애(-1)여도 던지지 않는다 (TTL 상한이 stale을 흡수)', async () => {
    const redis = buildMockRedis({ safeIncr: jest.fn().mockResolvedValue(-1) });
    await expect(buildStore(redis).invalidate()).resolves.toBeUndefined();
  });

  it('currentVersion — 키 없음(콜드 스타트)·장애 모두 초기값 0', async () => {
    expect(await buildStore(buildMockRedis()).currentVersion()).toBe(0);
  });

  it('currentVersion — 저장된 버전을 숫자로 파싱, 숫자가 아니면 직전 값 유지', async () => {
    expect(await buildStore(buildMockRedis({ safeGet: jest.fn().mockResolvedValue('42') })).currentVersion()).toBe(42);
    expect(await buildStore(buildMockRedis({ safeGet: jest.fn().mockResolvedValue('oops') })).currentVersion()).toBe(0);
  });

  it('Redis 장애 시 직전 성공 버전을 유지한다 — 0 반환으로 캐시가 전면 무력화되지 않게(장애의 DB 전파 차단)', async () => {
    const redis = buildMockRedis({ safeGet: jest.fn().mockResolvedValueOnce('7').mockResolvedValue(null) });
    const store = buildStore(redis);

    expect(await store.currentVersion()).toBe(7); // 정상 조회 — 직전 값 갱신
    expect(await store.currentVersion()).toBe(7); // 장애(null) — 직전 성공 값 유지(캐시 계속 동작)
  });
});
