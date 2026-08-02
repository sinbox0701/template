import { Injectable } from '@nestjs/common';

import { FrameworkLogger } from '@/core/logger/framework-logger';
import { SessionLedgerPort, SessionLoginEntry, SessionRevokeReason } from '@/modules/auth/session-ledger.port';

import { User } from '../entity/user.entity';
import { UserSession } from '../entity/user-session.entity';
import { UserSessionRepository } from '../repository/user-session.repository';

/**
 * `SessionLedgerPort`의 identity 구현 — auth의 세션 원장 기록을 user_sessions 테이블에 남긴다.
 * 원장은 감사 보조다: 실패는 로그인/refresh 판정과 분리해서 다룬다(계약은 포트 JSDoc 참조).
 */
@Injectable()
export class SessionLedgerAdapter implements SessionLedgerPort {
  private readonly logger = new FrameworkLogger(SessionLedgerAdapter.name);

  constructor(private readonly repo: UserSessionRepository) {}

  async recordLogin(entry: SessionLoginEntry): Promise<void> {
    // 로그인 직후라 사용자 존재가 보장된다 — 로드 없이 참조만 만든다.
    const user = this.repo.getEntityManager().getReference(User, entry.userId);
    const session = UserSession.create({
      user,
      familyId: entry.familyId,
      tokenHash: entry.tokenHash,
      accessJti: entry.accessJti,
      deviceInfo: entry.deviceInfo,
      ip: entry.ip,
      userAgent: entry.userAgent,
      issuedAt: entry.issuedAt,
      expiresAt: entry.expiresAt,
    });
    await this.repo.save(session);
    // 정상 경로 부산물 — auth.service가 login 로그를 이미 남기므로 debug 레벨.
    this.logger.debug(`session recorded userId=${entry.userId} familyId=${entry.familyId}`);
  }

  async touchRotation(
    familyId: string,
    tokenHash: string,
    expiresAt: Date,
    usedAt: Date,
    accessJti: string,
  ): Promise<void> {
    const session = await this.repo.findByFamilyId(familyId);
    if (!session) {
      // 원장 도입 전 발급분 등 — 판정은 Redis가 이미 끝냈으므로 기록만 남기고 통과.
      this.logger.warn(`rotation without ledger row familyId=${familyId}`);
      return;
    }
    session.rotate(tokenHash, expiresAt, usedAt, accessJti);
    await this.repo.save(session);
  }

  async closeFamily(familyId: string, reason: SessionRevokeReason, at: Date): Promise<void> {
    const session = await this.repo.findByFamilyId(familyId);
    if (!session) {
      // 원장 도입 전 발급분 등 — 마감할 행이 없다는 사실만 남기고 통과(로그아웃 멱등 계약).
      this.logger.warn(`close without ledger row familyId=${familyId} reason=${reason}`);
      return;
    }
    if (session.revokedAt) {
      return; // 이미 마감 — 최초 사유를 보존한다(멱등).
    }
    session.revoke(reason, at);
    await this.repo.save(session);
    this.logger.debug(`session closed familyId=${familyId} reason=${reason}`);
  }

  async closeAllForUser(userId: number, reason: SessionRevokeReason, at: Date): Promise<number> {
    const closed = await this.repo.closeAllForUser(userId, reason, at);
    if (closed > 0) {
      this.logger.log(`sessions closed userId=${userId} reason=${reason} count=${closed}`);
    }
    return closed;
  }
}
