/**
 * 사용자 단위 세션 무효화 포트 — 계정 도메인(identity)이 상태 변경(삭제·권한 회수 등) 시
 * 동기 호출한다. auth가 계약을 정의하고 `AuthModule`이 구현(AuthService)을 바인딩·export한다.
 *
 * 구체 service를 배럴로 공개하는 대신 포트를 쓰는 이유(02-module-rules):
 * 구체 service 재수출은 `no-cross-module-services` 기계 검사를 우회하고, 상호 참조 모듈
 * (auth↔identity)의 순환 위험을 키운다 — `USER_CREDENTIAL_PORT`와 같은 해법.
 */
export interface SessionRevocationPort {
  /**
   * 사용자의 모든 활성 세션 무효화 — epoch+1(기존 AT 차단) + RT family 전부 폐기(refresh 우회
   * 차단) + 원장 일괄 마감.
   *
   * 기본은 던지지 않는 계약(내부 fail-open + 로깅)이라 호출측 흐름을 막지 않는다. 단
   * `AUTH_BLOCKLIST_FAIL_CLOSED=true` 운영에서는 **모든 단계를 마친 뒤** 미적용을 예외로
   * 올린다 — 이때도 상태 변경은 이미 커밋된 뒤이므로 호출측이 보상 책임을 진다.
   */
  revokeAllSessions(userId: number): Promise<void>;
  /**
   * 단일 세션(기기) 무효화 — RT family 폐기 + 현재 AT jti blocklist(즉시 차단).
   * **fail-closed(던지는 계약)**: 기기별 강제 로그아웃은 관리자가 "차단됐다"고 믿는 보안 액션이라
   * Redis 실패를 삼키지 않는다(로그아웃의 fail-open과 의도적 대비). accessJti가 null이면
   * (컬럼 도입 전 세션) RT 폐기만 — AT는 만료(최대 15m) 대기.
   *
   * 한계: jti의 신선도는 rotation 원장 갱신(fail-open)에 의존한다 — 갱신이 실패한 창에서는
   * 옛 jti가 차단되고 최신 AT가 만료까지 살 수 있다(구현이 warn으로 표면화). family 단위
   * blocklist 전환은 추후 검토 항목.
   */
  revokeSession(userId: number, familyId: string, accessJti: string | null): Promise<void>;
}

export const SESSION_REVOCATION_PORT = Symbol('SESSION_REVOCATION_PORT');
