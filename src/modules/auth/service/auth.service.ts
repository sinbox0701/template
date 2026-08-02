import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';

import { createHash } from 'crypto';

import { HttpException } from '@/common/exceptions';
import { parseDurationToSeconds } from '@/common/utils/time.util';
import { FrameworkLogger } from '@/core/logger/framework-logger';
import { RedisClient } from '@/lib/redis/redis.client';

import { BLOCKLIST_PREFIX, LOGIN_FAIL_PREFIX } from '../auth.constants';
import { LoginRequest } from '../dto/login.dto';
import { AccountLoggedInEvent } from '../event/account-logged-in.event';
import { AccountLoggedOutEvent } from '../event/account-logged-out.event';
import { AccountLoginFailedEvent } from '../event/account-login-failed.event';
import { AuthEvent } from '../event/auth-event.constant';
import { SessionRevokedEvent } from '../event/session-revoked.event';
import { AUTH_ERROR_CODES, AUTH_EXCEPTIONS } from '../exception/auth.exception';
import { SESSION_LEDGER_PORT, SessionClientInfo, SessionLedgerPort, SessionRevokeReason } from '../session-ledger.port';
import { SessionRevocationPort } from '../session-revocation.port';
import { RefreshTokenStore } from '../store/refresh-token.store';
import { SessionEpochStore } from '../store/session-epoch.store';
import { AuthIdentity, USER_CREDENTIAL_PORT, UserCredentialPort } from '../user-credential.port';

import { RefreshTokenPayload, TokenService } from './token.service';

export interface IssuedTokens {
  accessToken: string;
  refreshToken: string;
  identity: AuthIdentity;
}

/**
 * 인증 유스케이스: 로그인 / refresh(rotation) / 로그아웃.
 * User 엔티티는 모른다 — `UserCredentialPort`(identity 도메인이 구현)에만 의존한다.
 */
@Injectable()
export class AuthService implements SessionRevocationPort {
  private readonly logger = new FrameworkLogger(AuthService.name);

  private readonly blocklistFailClosed: boolean;

  constructor(
    @Inject(USER_CREDENTIAL_PORT) private readonly users: UserCredentialPort,
    private readonly token: TokenService,
    private readonly refreshStore: RefreshTokenStore,
    private readonly sessionEpoch: SessionEpochStore,
    private readonly redis: RedisClient,
    private readonly configService: ConfigService,
    @Inject(SESSION_LEDGER_PORT) private readonly sessionLedger: SessionLedgerPort,
    private readonly eventEmitter: EventEmitter2,
  ) {
    this.blocklistFailClosed = this.configService.get<boolean>('auth.blocklistFailClosed') ?? false;
  }

  /**
   * 로그인: (잠금 확인) → 자격 검증 → AT + RT(family) 발급 → 세션 원장 기록.
   *
   * IP 기반 ThrottlerGuard(분당 5회) 위에, 계정(email) 단위 lockout을 더한다 — 분산 IP
   * credential stuffing 완화. 카운터는 Redis. Redis 장애 시 safe* 가 fail-open(throttler가 1차 방어).
   * 실패 로그인은 원장에 남기지 않는다(로그인 이력·실패는 감사로그 도메인 소유 — 이벤트로 발행).
   */
  async login(dto: LoginRequest, client: SessionClientInfo): Promise<IssuedTokens> {
    const { email, password } = dto;
    const normalizedEmail = email.trim().toLowerCase();
    await this.assertNotLocked(normalizedEmail, client.ip);

    const identity = await this.users.validateCredentials(email, password);
    if (!identity) {
      const attempts = await this.recordFailedAttempt(normalizedEmail);
      this.logger.warn(`login failed email=${normalizedEmail} attempts=${attempts}`); // 무차별 대입 탐지용 감사 로그
      // 실패 이력의 저장 소유자는 감사로그 도메인 — 발행만 한다(원장에는 안 남김).
      this.eventEmitter.emit(
        AuthEvent.ACCOUNT_LOGIN_FAILED,
        new AccountLoginFailedEvent({
          email: normalizedEmail,
          ip: client.ip,
          attempts,
          locked: false,
          occurredAt: new Date(),
        }),
      );
      throw AUTH_EXCEPTIONS.INVALID_CREDENTIALS();
    }

    await this.clearFailedAttempts(normalizedEmail);
    const { family, jti } = await this.refreshStore.issue(identity.id);
    const epoch = await this.sessionEpoch.current(identity.id);
    const access = await this.token.signAccessToken(identity, epoch);
    const refreshToken = await this.token.signRefreshToken(identity.id, family, jti);

    // 원장 INSERT 실패 시 발급한 family를 되물리고 로그인 실패로 전파 — RT만 살아있는 고아 세션을
    // 만들지 않는다(원장 없는 활성 RT는 감사 공백). RT는 해시만 넘긴다(원문은 경계 밖 금지).
    const issuedAt = new Date();
    try {
      await this.sessionLedger.recordLogin({
        userId: identity.id,
        familyId: family,
        tokenHash: this.hashToken(refreshToken),
        accessJti: access.jti,
        issuedAt,
        expiresAt: this.refreshExpiresAt(issuedAt),
        ...client,
      });
    } catch (error) {
      // 원본(원장 실패)이 추적 정본 — 보상(revoke) 실패가 원본을 덮지 않게 분리 로깅 후 전파.
      this.logger.error(
        `session ledger insert failed userId=${identity.id} familyId=${family}`,
        error instanceof Error ? error.stack : String(error),
      );
      try {
        await this.refreshStore.revoke(identity.id, family);
      } catch {
        // family는 TTL로 자연 소멸 — 보상 실패는 위 error 로그로 추적한다.
      }
      throw error;
    }

    // 원장 기록까지 성공한 뒤에만 발행(04: 커밋 후 emit) — INSERT 실패 시 로그인 자체가 실패한다.
    this.eventEmitter.emit(
      AuthEvent.ACCOUNT_LOGGED_IN,
      new AccountLoggedInEvent({
        userId: identity.id,
        familyId: family,
        ip: client.ip,
        deviceInfo: client.deviceInfo,
        userAgent: client.userAgent,
        occurredAt: issuedAt,
      }),
    );
    this.logger.log(`login userId=${identity.id} teamId=${identity.teamId ?? '-'}`);
    return { accessToken: access.token, refreshToken, identity };
  }

  /**
   * 사용자의 모든 활성 세션 무효화. 권한 강등·계정 삭제·비밀번호 변경 등에서 호출한다.
   * ① 세션 epoch +1 → 기존 AT가 다음 요청부터 거부. ② RT family 전부 폐기 → `@Public` refresh로
   * 새 AT를 재발급받는 우회까지 차단. 둘을 함께 해야 "사용자 단위 무효화"가 완결된다.
   */
  async revokeAllSessions(userId: number): Promise<void> {
    // epoch/RT 스토어는 safe*라 Redis 장애 시 throw 없이 무효화가 "적용되지 않는다"(epoch -1).
    // 조용한 fail-open은 금지 — 본체 미적용을 error로 표면화한다.
    const epoch = await this.sessionEpoch.revokeAll(userId);
    if (epoch < 0) {
      this.logger.error(`revokeAllSessions NOT applied (redis down) userId=${userId} — 기존 AT/RT가 유효하게 남습니다`);
    }
    await this.refreshStore.revokeAllFamilies(userId);
    const revokedAt = new Date();
    // 원장 일괄 마감 — 상태 사실(사용자 무효화)의 감사 기록. 실패는 fail-open(warn).
    try {
      await this.sessionLedger.closeAllForUser(userId, SessionRevokeReason.REVOKED_USER, revokedAt);
    } catch (error) {
      this.logger.warn(
        `session ledger closeAll failed userId=${userId}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    // applied=false(Redis 장애로 미적용)도 사실대로 싣는다 — 감사가 실제 상태와 반대가 되지 않게.
    this.eventEmitter.emit(
      AuthEvent.SESSION_REVOKED,
      new SessionRevokedEvent({
        userId,
        familyId: null,
        reason: SessionRevokeReason.REVOKED_USER,
        applied: epoch >= 0,
        occurredAt: revokedAt,
      }),
    );
    this.logger.log(`revokeAllSessions userId=${userId} epochApplied=${epoch >= 0}`);
    // 미적용 전파는 **best-effort 단계(RT 폐기·원장 마감·감사 이벤트)를 모두 마친 뒤** 한다 —
    // 앞에서 던지면 Redis 장애와 무관한 Postgres 원장 마감까지 건너뛰어, fail-closed 쪽이
    // fail-open 보다 오히려 덜 회수하고 감사 기록만 유실한다.
    if (epoch < 0 && this.blocklistFailClosed) {
      throw AUTH_EXCEPTIONS.SESSION_REVOCATION_FAILED();
    }
  }

  /**
   * 단일 세션(기기) 무효화 — 포트 계약대로 fail-closed: Redis 실패는 전파한다(보안 액션).
   * 원장 마감은 호출측(identity 세션 서비스 — 원장 소유 도메인) 책임.
   */
  async revokeSession(userId: number, familyId: string, accessJti: string | null): Promise<void> {
    await this.refreshStore.revoke(userId, familyId); // redis.del — 장애 시 throw(전파)
    if (accessJti) {
      await this.blockAccessJti(accessJti);
    } else {
      // 원장에 jti가 없다(컬럼 도입 전 세션 또는 rotation 원장 갱신 실패) — AT는 만료(최대 15m) 대기.
      this.logger.warn(`revokeSession without accessJti userId=${userId} familyId=${familyId} — AT 즉시 차단 불가`);
    }
    // 이 지점 도달 = Redis 축 성공(fail-closed 계약) — applied 항상 true.
    this.eventEmitter.emit(
      AuthEvent.SESSION_REVOKED,
      new SessionRevokedEvent({
        userId,
        familyId,
        reason: SessionRevokeReason.REVOKED_SESSION,
        applied: true,
        occurredAt: new Date(),
      }),
    );
    this.logger.log(`revokeSession userId=${userId} familyId=${familyId} atBlocked=${accessJti !== null}`);
  }

  /** AT jti blocklist 등록 — TTL은 AT 수명(만료 후엔 가드가 서명 만료로 거부). */
  private async blockAccessJti(jti: string): Promise<void> {
    const ttl = parseDurationToSeconds(this.configService.getOrThrow<string>('auth.jwtExpiresIn'));
    await this.redis.set(`${BLOCKLIST_PREFIX}${jti}`, '1', 'EX', ttl);
  }

  private loginFailKey(email: string): string {
    return `${LOGIN_FAIL_PREFIX}${email}`;
  }

  /** 누적 실패가 max 이상이면 잠금(429). Redis 장애 시 카운터는 비활성(fail-open). */
  private async assertNotLocked(email: string, ip: string): Promise<void> {
    const max = this.configService.getOrThrow<number>('auth.maxLoginAttempts');
    const attempts = Number((await this.redis.safeGet(this.loginFailKey(email))) ?? 0);
    if (attempts >= max) {
      this.logger.warn(`login blocked (locked) email=${email} attempts=${attempts}`);
      // 잠금 차단도 실패 시도 — 감사에서 구분되도록 locked=true로 발행.
      this.eventEmitter.emit(
        AuthEvent.ACCOUNT_LOGIN_FAILED,
        new AccountLoginFailedEvent({ email, ip, attempts, locked: true, occurredAt: new Date() }),
      );
      throw AUTH_EXCEPTIONS.ACCOUNT_LOCKED();
    }
  }

  /** 실패 카운트 증가. 첫 실패에 잠금 윈도(TTL)를 건다. 반환: 현재 누적 횟수. */
  private async recordFailedAttempt(email: string): Promise<number> {
    const key = this.loginFailKey(email);
    const attempts = await this.redis.safeIncr(key); // Redis 장애 시 -1 → lockout 비활성
    if (attempts === 1) {
      const ttl = this.configService.getOrThrow<number>('auth.lockDurationMinutes') * 60;
      await this.redis.safeExpire(key, ttl);
    }
    return attempts;
  }

  private async clearFailedAttempts(email: string): Promise<void> {
    await this.redis.safeDel(this.loginFailKey(email));
  }

  /** refresh: RT 검증 + rotation(재사용 탐지) → 새 AT + RT 발급. */
  async refresh(refreshToken?: string): Promise<IssuedTokens> {
    // 쿠키 부재(undefined) 등 신뢰경계 입력을 명시 가드 — verify에 undefined를 넘기지 않는다.
    if (!refreshToken) {
      throw AUTH_EXCEPTIONS.INVALID_REFRESH_TOKEN();
    }
    let payload: RefreshTokenPayload;
    try {
      payload = await this.token.verifyRefreshToken(refreshToken);
    } catch {
      throw AUTH_EXCEPTIONS.INVALID_REFRESH_TOKEN();
    }

    let newJti: string;
    try {
      newJti = await this.refreshStore.rotate(payload.sub, payload.family, payload.jti); // 재사용 시 throw
    } catch (error) {
      // 재사용 탐지 = 탈취 의심 보안 이벤트 — store가 family를 이미 폐기했으므로 원장도 구분 사유로 마감.
      if (error instanceof HttpException && error.getCode() === AUTH_ERROR_CODES.REFRESH_TOKEN_REUSED) {
        await this.closeFamilyQuietly(payload.family, SessionRevokeReason.REUSE_DETECTED);
        this.emitSessionRevoked(payload.sub, payload.family, SessionRevokeReason.REUSE_DETECTED);
      }
      throw error;
    }
    const identity = await this.users.getIdentity(payload.sub);
    if (!identity) {
      await this.refreshStore.revoke(payload.sub, payload.family);
      await this.closeFamilyQuietly(payload.family, SessionRevokeReason.REVOKED_USER); // 계정 소멸/로그인 불가
      this.emitSessionRevoked(payload.sub, payload.family, SessionRevokeReason.REVOKED_USER);
      throw AUTH_EXCEPTIONS.INVALID_REFRESH_TOKEN();
    }

    const epoch = await this.sessionEpoch.current(identity.id);
    const access = await this.token.signAccessToken(identity, epoch);
    const rotated = await this.token.signRefreshToken(payload.sub, payload.family, newJti);

    // 원장 갱신 — "현재 유효 RT 해시"를 유지한다. 판정(재사용 탐지)은 위 rotate(Redis CAS)가 끝냈다.
    // 이 시점엔 Redis가 새 jti를 이미 확정했다 — 여기서 실패를 전파하면 클라이언트가 옛 RT로
    // 재시도하다 재사용 탐지에 걸려 family가 폐기(강제 로그아웃)된다. 원장은 판정 요소가
    // 아니므로(포트 계약) fail-open: 기록 실패는 로그로만 남기고 발급을 완료한다.
    const usedAt = new Date();
    try {
      await this.sessionLedger.touchRotation(
        payload.family,
        this.hashToken(rotated),
        this.refreshExpiresAt(usedAt),
        usedAt,
        access.jti,
      );
    } catch (error) {
      this.logger.warn(
        `session ledger touch failed userId=${identity.id} familyId=${payload.family}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }

    this.logger.log(`refresh userId=${identity.id}`);
    return { accessToken: access.token, refreshToken: rotated, identity };
  }

  /**
   * 로그아웃: AT를 blocklist에 등록 + RT family 폐기 + 세션 원장 마감. 멱등(무효 토큰은 조용히 통과).
   * 실패 정책: **토큰 verify 실패 = 정상 멱등(조용)** / **인프라(Redis·원장) 실패 = warn 로깅 후 계속**
   * — 로그아웃은 항상 200이어야 하지만 무효화 누락은 흔적이 남아야 한다.
   * 한계: RT는 httpOnly 쿠키로만 발급되므로 쿠키 없는 클라이언트(헤더 인증)의 로그아웃은 AT
   * blocklist까지만 — RT family는 만료(TTL)로만 소멸한다.
   */
  async logout(accessToken?: string, refreshToken?: string): Promise<void> {
    // 감사 이벤트 재료 — AT/RT 어느 쪽에서든 주체가 확인되면 발행한다(둘 다 무효면 스킵 — 주체 불명).
    let loggedOutUserId: number | null = null;
    let loggedOutFamilyId: string | null = null;
    if (accessToken) {
      let payload;
      try {
        payload = await this.token.verifyAccessToken(accessToken);
      } catch {
        payload = null; // 이미 만료/무효한 AT면 blocklist 불필요(정상 멱등).
      }
      if (payload) {
        loggedOutUserId = payload.sub;
        try {
          const ttl = parseDurationToSeconds(this.configService.getOrThrow<string>('auth.jwtExpiresIn'));
          await this.redis.set(`${BLOCKLIST_PREFIX}${payload.jti}`, '1', 'EX', ttl);
          this.logger.log(`logout userId=${payload.sub} jti=${payload.jti}`);
        } catch (error) {
          // Redis 장애 — AT가 만료(최대 15m)까지 살아있는 무효화 누락. 침묵 금지.
          this.logger.warn(
            `logout blocklist failed userId=${payload.sub} jti=${payload.jti}: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }
    }
    if (refreshToken) {
      let payload: RefreshTokenPayload | null;
      try {
        payload = await this.token.verifyRefreshToken(refreshToken);
      } catch {
        payload = null; // 무효 RT면 폐기할 것 없음(정상 멱등).
      }
      if (payload) {
        loggedOutUserId = loggedOutUserId ?? payload.sub;
        loggedOutFamilyId = payload.family;
        try {
          await this.refreshStore.revoke(payload.sub, payload.family);
        } catch (error) {
          this.logger.warn(
            `logout revoke failed userId=${payload.sub} familyId=${payload.family}: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
        // 원장 마감 — 판정(Redis 폐기)과 분리된 감사 보조. 어댑터가 무행/기마감을 관대 처리한다.
        await this.closeFamilyQuietly(payload.family, SessionRevokeReason.LOGOUT);
      }
    }
    if (loggedOutUserId !== null) {
      this.eventEmitter.emit(
        AuthEvent.ACCOUNT_LOGGED_OUT,
        new AccountLoggedOutEvent({ userId: loggedOutUserId, familyId: loggedOutFamilyId, occurredAt: new Date() }),
      );
    }
  }

  /** family 단위 무효화 감사 이벤트 — 폐기는 store가 이미 확정한 뒤라 applied=true. */
  private emitSessionRevoked(userId: number, familyId: string, reason: SessionRevokeReason): void {
    this.eventEmitter.emit(
      AuthEvent.SESSION_REVOKED,
      new SessionRevokedEvent({ userId, familyId, reason, applied: true, occurredAt: new Date() }),
    );
  }

  /** 원장 마감 fail-open 래퍼 — 판정은 Redis가 정본, 원장(감사 보조) 실패는 warn만 남긴다. */
  private async closeFamilyQuietly(familyId: string, reason: SessionRevokeReason): Promise<void> {
    try {
      await this.sessionLedger.closeFamily(familyId, reason, new Date());
    } catch (error) {
      this.logger.warn(
        `session ledger close failed familyId=${familyId} reason=${reason}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  /** 원장용 RT 해시 — 결정적 대조가 필요해 sha256(argon2는 솔트 때문에 부적합). 원문 저장 금지. */
  private hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  private refreshExpiresAt(from: Date): Date {
    const ttl = parseDurationToSeconds(this.configService.getOrThrow<string>('auth.refreshExpiresIn'));
    return new Date(from.getTime() + ttl * 1000);
  }
}
