import { PolicyStatement } from './policy.schema';
import { PolicyActor } from './policy-actor.type';
import { PolicyDocumentSource } from './policy-document.source';

/**
 * 정책/부착 캐시 무효화 — **세션 epoch(사용자 축)와 별개의 축이다.** epoch는 "이 사용자의
 * 토큰을 전부 무효화"이고, 여기는 "정책·부착 데이터가 바뀌었으니 캐시를 다시 읽어라"다.
 * 혼용하지 않는다.
 *
 * 방식: **버전 카운터(pull) + TTL 병행.** pub/sub(push)는 구독이 끊긴 사이의 이벤트가
 * 유실되면 stale이 영구화된다 — 버전 비교는 조회 시점에 당겨오므로 유실이 없고, 구독
 * 연결 관리가 필요 없으며 멀티 인스턴스에 안전하다. TTL은 버전 소스 장애 시의 상한선.
 *
 * Redis 구현(INCR / GET)은 identity 도메인이 바인딩한다. 발행측(정책·부착 서비스)은
 * 문서 수정·부착 변경·deprecated 전환 시 `invalidate()`를 호출한다.
 */
export interface PolicyCacheInvalidator {
  /** 정책/부착 변경을 알린다 — 버전이 올라가고, 모든 인스턴스의 캐시가 다음 조회에서 재로드된다. */
  invalidate(): Promise<void>;
}

export interface PolicyCacheVersionSource {
  /** 현재 버전. 캐시 항목의 스탬프와 다르면 재로드한다. */
  currentVersion(): Promise<number>;
}

/** 개발·테스트용 인메모리 버전 카운터 — 발행·조회 겸용. */
export class InMemoryPolicyCacheVersion implements PolicyCacheInvalidator, PolicyCacheVersionSource {
  private version = 0;

  invalidate(): Promise<void> {
    this.version += 1;
    return Promise.resolve();
  }

  currentVersion(): Promise<number> {
    return Promise.resolve(this.version);
  }
}

interface CacheEntry {
  statements: readonly PolicyStatement[];
  version: number;
  loadedAt: number;
}

/**
 * 천장·역할 부여를 캐시하는 source 데코레이터.
 *
 * - **천장·역할만 캐시한다** — 세팅 후 잘 안 바뀌는 축. 캐시 키는 팀 id / 역할 id.
 * - **개인 부여는 캐시하지 않는다** — 항상 delegate로 통과시켜, 팀장이 방금 부착한 조각이
 *   재로그인 없이 다음 요청에 바로 반영된다.
 * - 무효화: 조회마다 버전을 비교(pull)하고, 다르면 재로드. `ttlMs`가 지나도 재로드.
 */
export class CachedPolicyDocumentSource implements PolicyDocumentSource {
  private readonly ceilingCache = new Map<string, CacheEntry>();
  private readonly roleCache = new Map<string, CacheEntry>();

  constructor(
    private readonly delegate: PolicyDocumentSource,
    private readonly versions: PolicyCacheVersionSource,
    private readonly options: { ttlMs?: number; now?: () => number } = {},
  ) {}

  async getCeiling(actor: PolicyActor): Promise<readonly PolicyStatement[]> {
    if (actor.teamId === null) return [];
    return this.cached(this.ceilingCache, String(actor.teamId), () => this.delegate.getCeiling(actor));
  }

  async getRoleGrants(actor: PolicyActor): Promise<readonly PolicyStatement[]> {
    if (actor.roleId === null) return [];
    return this.cached(this.roleCache, String(actor.roleId), () => this.delegate.getRoleGrants(actor));
  }

  /** 개인 부여는 캐시 없이 항상 위임 — 위임 즉시 반영의 근거. */
  getUserGrants(actor: PolicyActor): Promise<readonly PolicyStatement[]> {
    return this.delegate.getUserGrants(actor);
  }

  private async cached(
    cache: Map<string, CacheEntry>,
    key: string,
    load: () => Promise<readonly PolicyStatement[]>,
  ): Promise<readonly PolicyStatement[]> {
    const now = (this.options.now ?? Date.now)();
    const version = await this.versions.currentVersion();

    const entry = cache.get(key);
    const fresh =
      entry !== undefined &&
      entry.version === version &&
      (this.options.ttlMs === undefined || now - entry.loadedAt < this.options.ttlMs);
    if (fresh) return entry.statements;

    const statements = await load();
    cache.set(key, { statements, version, loadedAt: now });
    return statements;
  }
}
