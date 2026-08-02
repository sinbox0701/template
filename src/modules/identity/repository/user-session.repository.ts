import { Injectable } from '@nestjs/common';
import { EntityManager } from '@mikro-orm/postgresql';

import { BaseRepository } from '@/common/base/base.repository';
import { SessionRevokeReason } from '@/modules/auth/session-ledger.port';

import { UserSession } from '../entity/user-session.entity';

@Injectable()
export class UserSessionRepository extends BaseRepository<UserSession> {
  constructor(em: EntityManager) {
    super(em, UserSession);
  }

  /**
   * rotation 갱신 경로의 행 식별 — family는 미삭제(soft-delete 제외) 행에서 unique.
   * revoked(폐기) 필터는 걸지 않는다: 폐기 세션의 rotation은 Redis(RefreshTokenStore)가
   * 앞단에서 거부하므로 여기 도달하지 않고, 원장은 판정 요소가 아니다.
   */
  findByFamilyId(familyId: string): Promise<UserSession | null> {
    return this.findOne({ familyId });
  }

  /**
   * RT 만료분 일괄 마감 — 만료됐는데 미마감인 행만 `expired`로 꺾는다(크론 배치).
   * nativeUpdate 단일 UPDATE: UoW/identity map/version 증가/updatedAt onUpdate를 전부 우회한다
   * (bulkSoftDelete와 같은 계약) — updatedAt은 수동으로 함께 세팅해 감사 흔적을 맞춘다.
   * revokedAt은 "마감 처리 시각"이다(실제 만료 시점은 expiresAt 컬럼이 이미 보존). 반환: 마감 건수.
   */
  closeExpired(now: Date, reason: SessionRevokeReason): Promise<number> {
    return this.nativeUpdate(
      { expiresAt: { $lt: now }, revokedAt: null },
      { revokedAt: now, revokeReason: reason, updatedAt: now },
    );
  }

  findById(id: number): Promise<UserSession | null> {
    return this.findOne({ id });
  }

  /** 활성 세션 목록 — 미마감 + 미만료(마감 크론은 매시라 만료분이 최대 1시간 잔존), 최근 사용 순. */
  findActiveByUser(userId: number): Promise<UserSession[]> {
    return this.find(
      { user: userId, revokedAt: null, expiresAt: { $gt: new Date() } },
      { orderBy: { lastUsedAt: 'DESC' } },
    );
  }

  /** 사용자의 활성 세션 일괄 마감 — closeExpired와 같은 nativeUpdate 계약(우회 사항은 위 JSDoc). */
  closeAllForUser(userId: number, reason: SessionRevokeReason, at: Date): Promise<number> {
    return this.nativeUpdate({ user: userId, revokedAt: null }, { revokedAt: at, revokeReason: reason, updatedAt: at });
  }
}
