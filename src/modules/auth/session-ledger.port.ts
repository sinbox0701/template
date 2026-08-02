/**
 * 세션 원장(user_sessions) 기록 포트(DIP) — auth 모듈이 identity 도메인의 원장 엔티티에
 * 의존하지 않도록 한다. identity 도메인이 구현해 `SESSION_LEDGER_PORT` 토큰에 바인딩한다
 * (`USER_CREDENTIAL_PORT`와 같은 선례).
 *
 * 원장은 **감사 보조 원장**이다 — RT rotation·재사용 탐지 판정은 Redis(RefreshTokenStore)가
 * 하고, 원장은 "누가 언제 어디서 접속했나"를 영구 조회 가능하게 남긴다.
 * RT는 **결정적 해시(sha256)**만 전달한다 — 원문은 이 경계를 넘지 않는다.
 */

/** UA 대분류 — 원장 device_info 값 집합 (외부 파서 없이 4종 고정). */
export enum SessionDeviceType {
  MOBILE = 'Mobile',
  TABLET = 'Tablet',
  PC = 'PC',
  UNKNOWN = 'Unknown',
}

/** 로그인 시점에 HTTP 계층에서 수집하는 클라이언트 정보. */
export interface SessionClientInfo {
  ip: string;
  userAgent: string;
  deviceInfo: SessionDeviceType;
}

export interface SessionLoginEntry extends SessionClientInfo {
  userId: number;
  /** RT rotation 단위(family) — 원장 행 식별키(활성 unique). */
  familyId: string;
  /** RT sha256 hex — 원문 저장 금지. */
  tokenHash: string;
  /** 현재 유효 AT의 jti — 기기별 강제 로그아웃의 blocklist 대상. */
  accessJti: string;
  issuedAt: Date;
  expiresAt: Date;
}

/** 원장 마감 사유 — revoke_reason 컬럼 값 집합. */
export enum SessionRevokeReason {
  /** 사용자 로그아웃. */
  LOGOUT = 'logout',
  /** RT 만료분 배치 마감 (크론). */
  EXPIRED = 'expired',
  /** 기기별 강제 로그아웃. */
  REVOKED_SESSION = 'revoked_session',
  /** 사용자 단위 전체 무효화 — 계정 삭제·권한 회수 등. */
  REVOKED_USER = 'revoked_user',
  /** RT 재사용 탐지(탈취 의심)로 family 폐기 — 감사에서 구분돼야 하는 보안 이벤트. */
  REUSE_DETECTED = 'reuse_detected',
}

export interface SessionLedgerPort {
  /** 로그인 성공 시 원장 행 INSERT. 다기기 = 계정당 여러 행. */
  recordLogin(entry: SessionLoginEntry): Promise<void>;
  /**
   * RT rotation 성공 시 원장의 현재 해시·만료·최근 사용 시각 갱신.
   * 대응 행이 없으면(원장 도입 전 발급분 등) 기록만 남기고 통과한다 — 인증 판정 요소가 아니다.
   */
  touchRotation(familyId: string, tokenHash: string, expiresAt: Date, usedAt: Date, accessJti: string): Promise<void>;
  /**
   * 원장 행 마감(revoked_at·revoke_reason) — 행 삭제 아님(감사 이력 보존).
   * 무행은 기록만 남기고 통과, 이미 마감된 행은 멱등 스킵(최초 사유 보존).
   */
  closeFamily(familyId: string, reason: SessionRevokeReason, at: Date): Promise<void>;
  /** 사용자의 활성 원장 행 일괄 마감 — revokeAllSessions(사용자 단위 무효화)와 짝. 반환: 마감 건수. */
  closeAllForUser(userId: number, reason: SessionRevokeReason, at: Date): Promise<number>;
}

export const SESSION_LEDGER_PORT = Symbol('SESSION_LEDGER_PORT');
