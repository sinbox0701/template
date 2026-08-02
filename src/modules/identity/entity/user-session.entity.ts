import { Ref, ref } from '@mikro-orm/core';
import { Entity, Index, ManyToOne, Property } from '@mikro-orm/decorators/legacy';

import { VersionedEntity } from '@/common/base/versioned.entity';

import { User } from './user.entity';

/**
 * RT/세션 원장 — 다기기 = 계정당 여러 행. "누가 언제 어디서 접속했나"를 DB에 영구·조회 가능하게
 * 남긴다(Redis는 무효화 캐시일 뿐 — 판정은 Redis, 원장은 감사). RT는 해시만 저장한다(원본 금지).
 *
 * 로그인 실패·이력 이벤트는 여기 안 남긴다 — 감사로그 도메인 소유(identity는 이벤트 발행만).
 * 도메인 내부 테이블 — 외부 FK·직접 조인 금지.
 */
@Entity()
// family_id unique — RT rotation 단위(family)의 원장 유일성.
@Index({
  name: 'user_sessions_family_id_active_uq',
  expression:
    'create unique index if not exists "user_sessions_family_id_active_uq" on "user_sessions" ("family_id") where "deleted_at" is null',
})
// 활성 세션 조회·기기별 강제 로그아웃 핫패스. FK 풀 인덱스는 별도(부모 삭제 검증용).
@Index({
  name: 'user_sessions_user_id_active_idx',
  expression:
    'create index if not exists "user_sessions_user_id_active_idx" on "user_sessions" ("user_id") where "revoked_at" is null',
})
export class UserSession extends VersionedEntity {
  // FK 컬럼은 인덱스 필수(10-query-strategy) — partial 인덱스는 FK 검증을 못 돕는다.
  @ManyToOne(() => User, { ref: true, index: true, deleteRule: 'restrict' })
  user!: Ref<User>;

  /** RT family (rotation 단위). */
  @Property({ type: 'varchar', length: 100 })
  familyId!: string;

  /** RT 해시 — rotation 검증 경로라 인덱스. */
  @Property({ type: 'varchar', length: 255, index: true })
  tokenHash!: string;

  /** 현재 유효 AT의 jti — 기기별 강제 로그아웃 시 blocklist 대상. rotation마다 갱신. */
  @Property({ type: 'varchar', length: 36, nullable: true })
  accessJti?: string;

  /** 기기 구분 (PC/모바일 등). */
  @Property({ type: 'varchar', length: 100 })
  deviceInfo!: string;

  @Property({ columnType: 'inet' })
  ip!: string;

  @Property({ type: 'timestamptz' })
  issuedAt!: Date;

  @Property({ type: 'timestamptz' })
  lastUsedAt!: Date;

  @Property({ type: 'timestamptz' })
  expiresAt!: Date;

  /** 강제 로그아웃/로그아웃 시각. null = 활성 세션. */
  @Property({ type: 'timestamptz', nullable: true })
  revokedAt?: Date;

  /** 값 어휘는 SessionRevokeReason(logout/expired/revoked_session/revoked_user/reuse_detected — auth 포트 소유). */
  @Property({ type: 'varchar', length: 50, nullable: true })
  revokeReason?: string;

  @Property({ type: 'varchar', length: 500 })
  userAgent!: string;

  static create(params: {
    user: User;
    familyId: string;
    tokenHash: string;
    accessJti: string;
    deviceInfo: string;
    ip: string;
    issuedAt: Date;
    expiresAt: Date;
    userAgent: string;
  }): UserSession {
    const session = new UserSession();
    session.user = ref(params.user);
    session.familyId = params.familyId;
    session.tokenHash = params.tokenHash;
    session.accessJti = params.accessJti;
    // 컬럼 제약(varchar)은 엔티티 불변식 — 초과분은 감사 가치가 낮아 여기서 자른다(공급자별 중복 방지).
    session.deviceInfo = params.deviceInfo.slice(0, 100);
    session.ip = params.ip;
    session.issuedAt = params.issuedAt;
    session.lastUsedAt = params.issuedAt;
    session.expiresAt = params.expiresAt;
    session.userAgent = params.userAgent.slice(0, 500);
    return session;
  }

  /** RT rotation — 같은 family에서 해시·만료·현재 AT jti를 갱신한다. 재사용 탐지 규칙은 서비스 소관. */
  rotate(tokenHash: string, expiresAt: Date, usedAt: Date, accessJti: string): void {
    this.tokenHash = tokenHash;
    this.expiresAt = expiresAt;
    this.lastUsedAt = usedAt;
    this.accessJti = accessJti;
  }

  revoke(reason: string, at: Date): void {
    this.revokedAt = at;
    this.revokeReason = reason;
  }
}
