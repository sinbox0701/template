import { SessionDeviceType } from '@/modules/auth/session-ledger.port';

/** 세션 원장 행 요약 — tokenHash·accessJti 같은 자격증명 파생값은 노출하지 않는다. */
export class UserSessionData {
  /** 세션 ID */
  id!: number;

  /** 소유 계정 ID */
  userId!: number;

  /** 기기 대분류 */
  deviceInfo!: SessionDeviceType;

  /** 접속 IP @example "10.0.0.7" */
  ip!: string;

  /** User-Agent 원문 (500자 절단 저장) */
  userAgent!: string;

  /** 로그인(발급) 시각 */
  issuedAt!: Date;

  /** 마지막 사용(rotation) 시각 */
  lastUsedAt!: Date;

  /** RT 만료 시각 */
  expiresAt!: Date;

  /** 무효화 시각 — 활성 목록에선 없음, 강제 로그아웃 응답에서 상태전이 확인용 */
  revokedAt?: Date;
}
