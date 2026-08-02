/**
 * auth 도메인이 발행하는 이벤트 이름 상수 (감사 이벤트).
 *
 * 로그인 이력·실패·세션 무효화의 **소유자는 감사로그 도메인**이다 — auth는 발행만 하고
 * 핸들러를 두지 않는다(수신자 없는 발행은 no-op). 감사 도메인 등재 시 action 체계 매핑을 협의한다.
 * 네임스페이스 컨벤션: `<도메인>.<엔티티>.<과거형>` (02-module-rules).
 *
 * **소비자 계약**:
 * - 핸들러는 반드시 `@OnEvent(name, { async: true })` — `emit`은 동기라 동기 핸들러의 예외가
 *   발행 지점(로그인 등)으로 전파돼 이미 성공한 요청을 뒤집는다.
 * - 페이로드 클래스는 감사 도메인이 붙는 시점에 그쪽 `event/`로 이관하거나(02: payload는 소비
 *   도메인 소유) auth 배럴로 공개할지 함께 결정한다 — 현재는 소비자 부재라 auth에 둔다.
 *
 * **엔티티 세그먼트가 `account`인 이유**: auth는 User 엔티티를 모른다(DIP — UserCredentialPort).
 * identity의 `identity.user.created`와 주체는 같지만 도메인 어휘가 달라 이름이 갈린다.
 *
 * **`SESSION_REVOKED`의 reason 커버리지**: `revoked_session`(기기별)·`revoked_user`(사용자 단위)·
 * `reuse_detected`(탈취 의심)·계정 소멸. `expired`(크론 배치 마감)는 사용자 행위가 아니라
 * 발행하지 않는다 — 필요해지면 배치 요약 이벤트로 별도 설계.
 */
export const AuthEvent = {
  ACCOUNT_LOGGED_IN: 'auth.account.logged_in',
  ACCOUNT_LOGIN_FAILED: 'auth.account.login_failed',
  ACCOUNT_LOGGED_OUT: 'auth.account.logged_out',
  SESSION_REVOKED: 'auth.session.revoked',
} as const;
