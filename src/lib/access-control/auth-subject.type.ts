/**
 * 인증된 주체(principal). AuthGuard가 검증 후 `request.user`에 주입한다.
 *
 * 판정 재료 2축(소속팀/역할)은 AT 클레임에서 오며 `PolicyActor`와 1:1로 대응한다 —
 * Tier1 가드는 이 값만으로 1차 판정한다(DB 안 침). 미배정은 null.
 * 전역 bypass 역할은 없다 — 관리자 전권은 정책 부착(전권 statement)으로 표현한다.
 * 도메인 단계에서 필드를 확장한다(예: tenantId 등).
 */
export interface AuthSubject {
  id: string | number;
  jti: string;
  /** 소속팀 id — 천장(permission boundary) 축. 미배정이면 null. */
  teamId: number | null;
  /** 역할(권한군) id — 소속팀의 role. 미배정이면 null. */
  roleId: number | null;
  [key: string]: unknown;
}
