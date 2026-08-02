/** 로그아웃 이벤트 페이로드 — RT가 없던 로그아웃(헤더 인증 클라이언트)은 familyId가 null. */
export class AccountLoggedOutEvent {
  readonly userId: number;
  readonly familyId: string | null;
  readonly occurredAt: Date;

  constructor(props: { userId: number; familyId: string | null; occurredAt: Date }) {
    this.userId = props.userId;
    this.familyId = props.familyId;
    this.occurredAt = props.occurredAt;
  }
}
