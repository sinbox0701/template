/** 실패 이벤트의 email 상한 — 미인증 요청 본문에서 오는 값이라 감사 저장으로 흘리기 전에 자른다. */
const EMAIL_MAX = 255;

/**
 * 로그인 실패 이벤트 페이로드 — 실패는 계정을 특정하지 못할 수 있어 userId 대신 정규화 email.
 * 실패 이력의 저장 소유자는 감사로그 도메인이다(세션 원장에는 남기지 않는다).
 */
export class AccountLoginFailedEvent {
  /** 소문자 정규화 + 길이 상한이 적용된 시도 email. */
  readonly email: string;
  readonly ip: string;
  /** 누적 실패 횟수 (Redis 카운터 — 장애 시 -1). */
  readonly attempts: number;
  /** 잠금(lockout) 차단 여부 — true면 자격 검증 전에 거부된 시도. */
  readonly locked: boolean;
  readonly occurredAt: Date;

  constructor(props: { email: string; ip: string; attempts: number; locked: boolean; occurredAt: Date }) {
    this.email = props.email.slice(0, EMAIL_MAX);
    this.ip = props.ip;
    this.attempts = props.attempts;
    this.locked = props.locked;
    this.occurredAt = props.occurredAt;
  }
}
