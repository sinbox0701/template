/**
 * statement 엔진의 actor/컨텍스트 입력 타입.
 *
 * `AuthSubject`(HTTP 인증 주체)와 의도적으로 분리한다 — JWT 페이로드 모양은 인증 개편에서
 * 바뀌지만, 엔진은 판정에 필요한 최소 사실만 받는다. 어댑터(provider)가 AuthSubject → PolicyActor
 * 매핑을 책임진다.
 */
export interface PolicyActor {
  userId: number | string;
  /** 소속팀. `${actor.team_id}` 치환의 재료이자 천장(permission boundary) 조회 키. 미배정이면 null. */
  teamId: number | string | null;
  /** 역할(권한군; 소속팀의 role). `${actor.role_id}` 치환의 재료이자 역할 부여 조회 키. 미배정이면 null. */
  roleId: number | string | null;
  /**
   * 역할 **이름** — 리소스 주소의 role 슬롯(`{role_name}`) 해소용. 미배정이면 null.
   *
   * id가 아니라 이름을 쓰는 이유: 역할은 환경을 건너 같은 뜻이라 정책이 스냅샷으로 이식된다.
   * id로 박으면 다른 환경의 다른 역할을 조용히 가리킨다. (resource-name.ts 참조)
   */
  roleName?: string | null;
  /**
   * `{role_teams}` 해소용 — 내 역할에 속한 팀 id들.
   * **`undefined` = 미로드(미결)**, `[]` = 로드했는데 없음(확정 불일치).
   */
  roleTeamIds?: readonly (number | string)[];
}

/** PolicyActor에서 주소 매처가 쓰는 스코프 재료만 추린다. */
export function toResourceScope(actor: PolicyActor): {
  userId: string;
  teamId: string | null;
  roleName: string | null;
  roleTeamIds?: readonly string[];
} {
  return {
    userId: String(actor.userId),
    teamId: actor.teamId === null ? null : String(actor.teamId),
    roleName: actor.roleName ?? null,
    roleTeamIds: actor.roleTeamIds?.map(String),
  };
}

/**
 * 판정 대상 리소스의 속성. **2차 판정에서만 채워진다** — 1차(가드)는 실물을 로드하지 않으므로
 * undefined이고, 이때 condition 판정은 "미결"이 된다.
 */
export interface ResourceAttributes {
  /** 리소스 소유 팀 (`owner_team_id` condition 대조값). 리소스가 가진 유일한 소유 컬럼. */
  ownerTeamId?: number | string;
  /**
   * 소유 팀이 속한 역할(권한군) (`owner_role_id` 대조값). 리소스엔 없음 — 엔진이 team→role로 해소해 주입.
   * **해소 실패는 `null`(확정 불일치)** — undefined(미결)로 흘리면 관대 발동으로 열린다.
   */
  ownerRoleId?: number | string | null;
}

/**
 * 행위 대상인 사람의 속성 (`target.team_id`/`target.user_id` 대조값 — 팀장 위임·본인 판정용).
 * `undefined` = 미로드(미결 — 1차), `null` = 로드했는데 값 없음(확정 불일치 — mismatch).
 * 2차 호출자는 대상을 로드했으면 반드시 `?? null`로 없음을 확정 표기해야 한다.
 */
export interface TargetAttributes {
  teamId?: number | string | null;
  userId?: number | string | null;
}

/**
 * 인증 주체(AuthSubject) → 판정 주체(PolicyActor) 매핑 — 컨트롤러가 각자 복제하지 않도록 한 곳에 둔다.
 * `id`는 변환하지 않는다: 숫자 캐스팅은 비수치 id에서 NaN이 되어 개인 부여 조회가 조용히 비는다.
 */
export function toPolicyActor(subject: {
  id: number | string;
  teamId: number | null;
  roleId: number | null;
}): PolicyActor {
  return { userId: subject.id, teamId: subject.teamId, roleId: subject.roleId };
}
