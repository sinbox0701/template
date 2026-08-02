import { SessionRevokeReason } from '../session-ledger.port';

/**
 * 세션 강제 무효화 이벤트 페이로드 — 기기별(revokeSession)·사용자 단위(revokeAllSessions)·
 * refresh 경로(재사용 탐지·계정 소멸) 공용.
 * 행위자(관리자) id는 감사 도메인 action 등재 협의 시 확장한다(현재는 서버 로그의 by=로 추적).
 */
export class SessionRevokedEvent {
  readonly userId: number;
  /** 기기별·family 단위 무효화의 family. 사용자 단위 전체 무효화면 null. */
  readonly familyId: string | null;
  readonly reason: SessionRevokeReason;
  /**
   * 무효화가 **실제로 적용**됐는지. Redis 장애 시 epoch·RT 폐기가 조용히 미적용될 수 있어
   * (safe* 계약) 감사 기록이 실제 상태와 반대가 되지 않도록 사실을 그대로 싣는다.
   */
  readonly applied: boolean;
  readonly occurredAt: Date;

  constructor(props: {
    userId: number;
    familyId: string | null;
    reason: SessionRevokeReason;
    applied: boolean;
    occurredAt: Date;
  }) {
    this.userId = props.userId;
    this.familyId = props.familyId;
    this.reason = props.reason;
    this.applied = props.applied;
    this.occurredAt = props.occurredAt;
  }
}
