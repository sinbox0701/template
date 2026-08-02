import { coversResource, matchesAction } from './matchers';
import { PolicyCondition, PolicyStatement } from './policy.schema';
import { PolicyActor } from './policy-actor.type';
import { collectGrants, PolicyDocumentSource, TeamRoleSource } from './policy-document.source';

/**
 * 목록(list) 판정 — "이 actor가 이 액션으로 볼 수 있는 소유 팀 범위"를 계산해
 * repository의 WHERE 조건으로 주입할 수 있는 형태로 내려준다.
 *
 * 목록 조회는 단건 판정을 행마다 반복하지 않는다 — 애초에 남의 팀 것이 목록에 뜨지
 * 않아야 한다(cross-team 유출 최다 지점). condition 키가 4개뿐이라 스코프 컴파일이 가능하다.
 *
 * ⚠️ 알려진 한계 — 팀 축으로 표현할 수 없는 문장은 목록 계산에서 제외한다:
 * - 번호 콕집기(`res:project/7`) **allow**만 가진 actor는 목록에서 그 리소스를 못 본다(보수 — 덜 보여주는 쪽).
 * - 콕집기 **deny**는 목록을 못 좁힌다 — 목록에 뜨더라도 단건 접근(2차)이 막는다.
 *   목록 노출 자체가 민감한 리소스면 콕집기 deny로는 부족하다.
 * - `target.user_id`(본인 한정) 조건도 팀 축이 아니라 스코프로 환산하지 않는다(skip — 보수).
 */

/** repository 주입용 스코프. */
export type ListTeamScope =
  /** 아무것도 볼 수 없음 — 빈 결과를 반환하라. */
  | { type: 'none' }
  /** 소유 팀 무관 전부 — 단, excluded 팀은 제외(NOT IN). */
  | { type: 'all'; excludedTeamIds: ReadonlyArray<number | string> }
  /** 이 팀들 것만 (IN). */
  | { type: 'teams'; teamIds: ReadonlyArray<number | string> };

/** 내부 대수 표현 — all 플래그 + 팀 키 맵(문자열 정규화 키 → 원본 값). */
interface ScopeUnion {
  all: boolean;
  teams: Map<string, number | string>;
}

export class ListTeamScopeResolver {
  constructor(
    private readonly source: PolicyDocumentSource,
    private readonly teamRoles: TeamRoleSource,
  ) {}

  /**
   * actor가 `action`으로 접근 가능한 `kind` 리소스의 팀 스코프.
   * 최종 = (부여 allow − 부여 deny) ∩ (천장 allow − 천장 deny).
   *
   * `scopeAxis`는 **무엇의 팀인가**를 정한다:
   * - `owner`(기본) — 리소스의 소유 팀(`owner_team_id`/`owner_role_id`). 일반 리소스.
   * - `target` — **대상이 사람 자신**인 목록(계정 목록 등). 이때는 `target.team_id`가 곧 목록 축이므로
   *   그 조건을 스코프로 해석하고, 반대로 `owner_*` 조건은 채울 값이 없어 skip한다.
   */
  async resolve(
    actor: PolicyActor,
    action: string,
    kind: string,
    scopeAxis: 'owner' | 'target' = 'owner',
  ): Promise<ListTeamScope> {
    const listResource = `res:${kind}/*`;
    const [ceiling, grants] = await Promise.all([this.source.getCeiling(actor), collectGrants(this.source, actor)]);

    const grantScope = await this.bundleScope(grants, actor, action, listResource, scopeAxis);
    const ceilingScope = await this.bundleScope(ceiling, actor, action, listResource, scopeAxis);
    return intersect(grantScope, ceilingScope);
  }

  /** 묶음 하나의 스코프 = union(발동 allow) − union(발동 deny). */
  private async bundleScope(
    statements: readonly PolicyStatement[],
    actor: PolicyActor,
    action: string,
    listResource: string,
    scopeAxis: 'owner' | 'target',
  ): Promise<ListTeamScope> {
    // 목록 계산 대상: 액션 매치 + 종류 전체(`res:<kind>/*`)를 covers하는 문장만.
    // 콕집기(res:project/7)는 covers가 아니므로 자연히 제외된다(파일 상단 한계 참조).
    const eligible = statements.filter(
      (statement) => matchesAction(statement.actions, action) && coversResource(statement.resources, listResource),
    );

    const allows = await this.unionScope(
      eligible.filter((s) => s.effect === 'allow'),
      actor,
      scopeAxis,
    );
    const denies = await this.unionScope(
      eligible.filter((s) => s.effect === 'deny'),
      actor,
      scopeAxis,
    );

    if (denies.all) return { type: 'none' };
    if (allows.all) return { type: 'all', excludedTeamIds: [...denies.teams.values()] };
    for (const key of denies.teams.keys()) allows.teams.delete(key);
    return allows.teams.size ? { type: 'teams', teamIds: [...allows.teams.values()] } : { type: 'none' };
  }

  /** 문장들의 condition을 팀 스코프로 해석해 합집합한다. */
  private async unionScope(
    statements: readonly PolicyStatement[],
    actor: PolicyActor,
    scopeAxis: 'owner' | 'target',
  ): Promise<ScopeUnion> {
    const union: ScopeUnion = { all: false, teams: new Map() };
    for (const statement of statements) {
      const scope = await this.conditionScope(statement.condition, actor, scopeAxis);
      if (scope === 'skip') continue;
      if (scope === 'all') union.all = true;
      else for (const [key, value] of scope) union.teams.set(key, value);
    }
    return union;
  }

  /**
   * condition → 팀 제약. 해석 축(`scopeAxis`)에 따라 어떤 키를 목록 축으로 볼지 갈린다.
   * - 없음 → 'all' (무조건 적용)
   * - 축과 무관한 키가 있으면 → 'skip' (그 문장은 목록 스코프로 환산 불가 — 보수적으로 제외)
   * - `owner_team_id`/`target.team_id` → 치환한 팀 값들
   * - `owner_role_id` → 역할(권한군)을 teamsOfRole로 팀 집합 확장
   * - 두 키가 함께면 AND → 교집합
   */
  private async conditionScope(
    condition: PolicyCondition | undefined,
    actor: PolicyActor,
    scopeAxis: 'owner' | 'target',
  ): Promise<'all' | 'skip' | Map<string, number | string>> {
    if (!condition) return 'all';

    // 본인 한정(target.user_id)은 어느 축에서도 팀 스코프로 환산 불가 — 보수적으로 제외.
    if (condition['target.user_id'] !== undefined) return 'skip';

    if (scopeAxis === 'target') {
      // 대상이 사람인 목록: target.team_id 가 목록 축이고, owner_* 는 채울 값이 없다.
      if (condition.owner_team_id !== undefined || condition.owner_role_id !== undefined) return 'skip';
      const targetValue = condition['target.team_id'];
      if (targetValue === undefined) return 'all';
      return toTeamMap(substituteValues(targetValue, actor));
    }

    if (condition['target.team_id'] !== undefined) return 'skip';

    let scope: Map<string, number | string> | null = null;

    if (condition.owner_team_id !== undefined) {
      scope = toTeamMap(substituteValues(condition.owner_team_id, actor));
    }
    if (condition.owner_role_id !== undefined) {
      const roleValues = substituteValues(condition.owner_role_id, actor);
      const expanded = new Map<string, number | string>();
      for (const role of roleValues) {
        for (const teamId of await this.teamRoles.teamsOfRole(role)) expanded.set(String(teamId), teamId);
      }
      scope = scope === null ? expanded : intersectMaps(scope, expanded);
    }

    return scope ?? 'all';
  }
}

/**
 * `${actor.*}` 치환 — **placeholder 이름이 어떤 재료를 쓸지 정한다**(evaluate의 `matchers.substitute`와 동일 규칙).
 *
 * 조건 키와 placeholder는 서로 독립이라 `target.team_id: '${actor.role_id}'` 같은 문서도 저장 가능하다.
 * 여기서 키 기준으로 재료를 골라버리면 목록 스코프가 단건 판정과 **다른 값**으로 넓어져 타팀 대상이 샌다.
 */
function substituteValues(expected: string | string[], actor: PolicyActor): Array<number | string> {
  const values = Array.isArray(expected) ? expected : [expected];
  const resolved: Array<number | string> = [];
  for (const value of values) {
    if (value === '${actor.user_id}') {
      resolved.push(actor.userId);
    } else if (value === '${actor.team_id}') {
      if (actor.teamId !== null) resolved.push(actor.teamId); // 미배정이면 그 값은 기여 없음
    } else if (value === '${actor.role_id}') {
      if (actor.roleId !== null) resolved.push(actor.roleId);
    } else {
      resolved.push(value);
    }
  }
  return resolved;
}

function toTeamMap(values: Array<number | string>): Map<string, number | string> {
  return new Map(values.map((value) => [String(value), value]));
}

function intersectMaps(a: Map<string, number | string>, b: Map<string, number | string>): Map<string, number | string> {
  const result = new Map<string, number | string>();
  for (const [key, value] of a) if (b.has(key)) result.set(key, value);
  return result;
}

/** 부여 스코프 ∩ 천장 스코프. */
function intersect(a: ListTeamScope, b: ListTeamScope): ListTeamScope {
  if (a.type === 'none' || b.type === 'none') return { type: 'none' };
  if (a.type === 'all' && b.type === 'all') {
    return { type: 'all', excludedTeamIds: dedupe([...a.excludedTeamIds, ...b.excludedTeamIds]) };
  }
  if (a.type === 'all') return subtract(b as Extract<ListTeamScope, { type: 'teams' }>, a.excludedTeamIds);
  if (b.type === 'all') return subtract(a, b.excludedTeamIds);

  const bKeys = new Set(b.teamIds.map(String));
  const teamIds = a.teamIds.filter((teamId) => bKeys.has(String(teamId)));
  return teamIds.length ? { type: 'teams', teamIds } : { type: 'none' };
}

function subtract(
  scope: Extract<ListTeamScope, { type: 'teams' }>,
  excluded: ReadonlyArray<number | string>,
): ListTeamScope {
  const excludedKeys = new Set(excluded.map(String));
  const teamIds = scope.teamIds.filter((teamId) => !excludedKeys.has(String(teamId)));
  return teamIds.length ? { type: 'teams', teamIds } : { type: 'none' };
}

function dedupe(values: ReadonlyArray<number | string>): Array<number | string> {
  return [...new Map(values.map((value) => [String(value), value])).values()];
}
