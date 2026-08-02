import { Injectable } from '@nestjs/common';

import { FrameworkLogger } from '@/core/logger/framework-logger';
import { PolicyCacheInvalidator, PolicyCacheVersionSource } from '@/lib/access-control';
import { RedisClient } from '@/lib/redis/redis.client';

/** 전 인스턴스 공유 버전 카운터 키 — 세션 epoch(사용자 축)와 별개의 정책/부착 축. */
const POLICY_CACHE_VERSION_KEY = 'identity:policy:version';

/**
 * 정책 캐시 버전 카운터 (Redis) — 엔진 계약(`PolicyCacheInvalidator`/`PolicyCacheVersionSource`)의
 * 운영 구현. 정책·부착 변경 시 invalidate(INCR)하면 전 인스턴스의 캐시가 다음 조회에서
 * 버전 불일치로 재로드된다(pull — pub/sub 유실 문제 없음).
 *
 * Redis 장애 시 fail-open 시맨틱: **직전 성공 버전을 유지**한다 — 0 같은 고정값을 돌려주면
 * 캐시 스탬프와 항상 불일치해 캐시가 전면 무력화되고(매 요청 DB 재로드) 장애가 DB로 전파된다.
 * 직전 값을 유지하면 캐시는 계속 동작하고, 그 사이 놓친 무효화는 TTL(상한선)이 흡수한다 —
 * 캐시 데코레이터가 TTL을 병행하는 이유. (콜드 스타트의 키 없음도 초기값 0 유지로 동일하게 처리된다.)
 */
@Injectable()
export class PolicyCacheVersionStore implements PolicyCacheInvalidator, PolicyCacheVersionSource {
  private readonly logger = new FrameworkLogger(PolicyCacheVersionStore.name);

  /** 직전 성공 버전 — Redis 장애 시 반환값(캐시 유지용). 인스턴스 로컬로 충분하다. */
  private lastKnownVersion = 0;

  constructor(private readonly redis: RedisClient) {}

  async invalidate(): Promise<void> {
    const version = await this.redis.safeIncr(POLICY_CACHE_VERSION_KEY);
    if (version < 0) {
      this.logger.warn('policy cache invalidate 실패(Redis 장애) — TTL 상한까지 stale 허용');
      return;
    }
    this.logger.log(`policy cache invalidated version=${version}`);
  }

  async currentVersion(): Promise<number> {
    const value = await this.redis.safeGet(POLICY_CACHE_VERSION_KEY);
    if (value === null) return this.lastKnownVersion; // 장애·키 없음 — 직전 성공 값 유지(캐시 무력화 방지)
    const version = Number(value);
    if (!Number.isFinite(version)) return this.lastKnownVersion;
    this.lastKnownVersion = version;
    return version;
  }
}
