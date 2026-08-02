import { Inject, Injectable } from '@nestjs/common';

import { FrameworkLogger } from '@/core/logger/framework-logger';
import { PolicyActor, StatementAccessPolicyProvider } from '@/lib/access-control';
import { SessionDeviceType, SessionRevokeReason } from '@/modules/auth/session-ledger.port';
import { SESSION_REVOCATION_PORT, SessionRevocationPort } from '@/modules/auth/session-revocation.port';

import { UserSessionData } from '../dto/get-user-session.dto';
import { UserSession } from '../entity/user-session.entity';
import { SESSION_EXCEPTIONS } from '../exception/user-session.exception';
import { UserRepository } from '../repository/user.repository';
import { UserSessionRepository } from '../repository/user-session.repository';

/**
 * 세션 관리 유스케이스 — 활성 세션 조회 + 기기별 강제 로그아웃(세팅 화면용).
 *
 * **2차 판정 필수**: Tier1은 `res:user/*` kind 단위라 조건부 위임(`target.team_id`)이 관대
 * 발동으로 통과한다 — 특히 revoke는 대상 사용자가 URL에 없어(평탄화) 콕집기도 무력하다.
 * 여기서 세션 **소유자**의 실물 속성으로 확정 대조한다(policy-attachment 선례).
 *
 * 강제 로그아웃 순서: **Redis 축(RT 폐기 + AT blocklist)이 먼저** — 실효(차단)가 보장된 뒤에만
 * 원장을 마감한다. 포트는 fail-closed(던지는 계약)라 Redis 실패 시 원장은 그대로 남고 재시도
 * 가능하다(관리자가 "차단됐다"고 믿는데 미적용인 상태를 만들지 않는다).
 */
@Injectable()
export class UserSessionService {
  private readonly logger = new FrameworkLogger(UserSessionService.name);

  constructor(
    private readonly repo: UserSessionRepository,
    private readonly userRepo: UserRepository,
    private readonly provider: StatementAccessPolicyProvider,
    @Inject(SESSION_REVOCATION_PORT) private readonly sessionRevocation: SessionRevocationPort,
  ) {}

  /** 계정의 활성 세션 목록 — revoked·만료분 제외. 대상 계정 미존재는 404(다른 계정 API와 동일). */
  async getActiveSessions(actor: PolicyActor, userId: number): Promise<UserSessionData[]> {
    await this.authorizeOnOwner(actor, 'user:read', userId);
    const sessions = await this.repo.findActiveByUser(userId);
    return sessions.map((session) => this.toData(session));
  }

  /** 기기별 강제 로그아웃 — RT family 폐기 + 현재 AT blocklist 후 원장을 revoked_session으로 마감. */
  async revokeSession(actor: PolicyActor, sessionId: number): Promise<UserSessionData> {
    const session = await this.repo.findById(sessionId);
    if (!session) throw SESSION_EXCEPTIONS.NOT_FOUND();
    if (session.revokedAt) throw SESSION_EXCEPTIONS.ALREADY_REVOKED();
    await this.authorizeOnOwner(actor, 'user:manage', session.user.id);

    await this.sessionRevocation.revokeSession(session.user.id, session.familyId, session.accessJti ?? null);
    session.revoke(SessionRevokeReason.REVOKED_SESSION, new Date());
    await this.repo.save(session);
    this.logger.log(
      `session revoked id=${sessionId} userId=${session.user.id} familyId=${session.familyId} by=${actor.userId}`,
    );
    return this.toData(session);
  }

  /**
   * 2차 판정 — 세션의 **소유 계정** 속성으로 확정 대조. 소유자 속성 없음(소멸 등)은
   * `null`(확정 불일치)로 — 조건부 위임 문서는 mismatch, 무조건(전권) 문서만 통과(엔진 2-pass 계약).
   */
  private async authorizeOnOwner(actor: PolicyActor, action: 'user:read' | 'user:manage', userId: number) {
    const owner = await this.userRepo.findById(userId);
    if (!owner) throw SESSION_EXCEPTIONS.NOT_FOUND();
    const result = await this.provider.check(actor, action, `res:user/${userId}`, {
      target: { teamId: owner.team.id, userId: owner.id },
    });
    if (!result.allowed) {
      this.logger.warn(`session access denied actor=${actor.userId} action=${action} target=user/${userId}`);
      throw SESSION_EXCEPTIONS.ACCESS_DENIED();
    }
  }

  private toData(session: UserSession): UserSessionData {
    return {
      id: session.id,
      userId: session.user.id,
      deviceInfo: this.toDeviceType(session.deviceInfo),
      ip: session.ip,
      userAgent: session.userAgent,
      issuedAt: session.issuedAt,
      lastUsedAt: session.lastUsedAt,
      expiresAt: session.expiresAt,
      revokedAt: session.revokedAt ?? undefined,
    };
  }

  /** 문자열 컬럼 → enum 좁히기 — 어휘 밖 값은 UNKNOWN(스웨거/orval 타입 계약 보호). */
  private toDeviceType(value: string): SessionDeviceType {
    return (Object.values(SessionDeviceType) as string[]).includes(value)
      ? (value as SessionDeviceType)
      : SessionDeviceType.UNKNOWN;
  }
}
