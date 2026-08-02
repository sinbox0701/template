import { SessionDeviceType } from '../session-ledger.port';

/**
 * 로그인 성공 이벤트 페이로드 — 후속 처리(감사 기록)에 필요한 최소 식별자만(엔티티 참조 금지).
 * 원장 기록이 **성공한 뒤**에만 발행된다(04: 커밋 후 emit).
 * 동종 타입 필드가 많아 객체 파라미터를 쓴다 — 위치 인자는 순서 실수를 컴파일러가 못 잡는다.
 */
export class AccountLoggedInEvent {
  readonly userId: number;
  readonly familyId: string;
  readonly ip: string;
  readonly deviceInfo: SessionDeviceType;
  readonly userAgent: string;
  readonly occurredAt: Date;

  constructor(props: {
    userId: number;
    familyId: string;
    ip: string;
    deviceInfo: SessionDeviceType;
    userAgent: string;
    occurredAt: Date;
  }) {
    this.userId = props.userId;
    this.familyId = props.familyId;
    this.ip = props.ip;
    this.deviceInfo = props.deviceInfo;
    this.userAgent = props.userAgent;
    this.occurredAt = props.occurredAt;
  }
}
