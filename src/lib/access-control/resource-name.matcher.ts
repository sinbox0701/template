import {
  ParsedResourceName,
  parseResourceName,
  RESOURCE_FULL_WILDCARD,
  RoleScope,
  TeamScope,
  UserScope,
} from './resource-name';

/**
 * 리소스 주소 매처 — 패턴과 요청 주소의 포함관계 판정.
 *
 * 판정은 **슬롯 단위**다. prefix 문자열 매칭을 쓰지 않는다 — `project/*`가 `projectx/1`에
 * 매치되는 오염을 구조적으로 차단한다.
 *
 * ## 3값을 쓰는 이유
 *
 * 1차 판정(가드)에서는 실물도, 변수 해소에 필요한 재료(`{role_teams}`의 팀 목록)도 없을 수 있다.
 * 이때 축 판정을 참·거짓 둘로 뭉개면 한쪽이 반드시 틀린다:
 * - 거짓으로 뭉개면 → 2차라면 허용될 요청이 1차에서 **미리 403**
 * - 참으로 뭉개면 → 실제로는 안 맞는 금지문이 발동해 **엉뚱한 거부**, 반대로 allow는 fail-open
 *
 * 그래서 판정은 `indeterminate`를 따로 두고, 효과별 비대칭은 호출자가 정한다.
 * condition 판정(matchers.ts)이 쓰는 규칙과 같은 원리다:
 * - allow(overlaps): 미결이면 **발동**(관대) — 2차에서 확정된다
 * - deny(covers):   미결이면 **보류**(보수) — 2차에서 확정된다
 */

/** 축 판정 3값. */
export type ScopeMatch = 'match' | 'mismatch' | 'indeterminate';

/** 변수 슬롯(`{team_id}` 등) 해소 재료. */
export interface ResourceScopeContext {
  userId: string;
  /** 미배정이면 null — `{team_id}` 패턴은 아무것도 매치하지 않는다. */
  teamId: string | null;
  /** 미배정이면 null — `{role_name}` 패턴은 아무것도 매치하지 않는다. */
  roleName: string | null;
  /**
   * `{role_teams}` 해소용 — 내 역할에 속한 팀 id들.
   * **`undefined` = 미로드(미결)**, `[]` = 로드했는데 없음(확정 불일치).
   */
  roleTeamIds?: readonly string[];
}

function and(a: ScopeMatch, b: ScopeMatch): ScopeMatch {
  if (a === 'mismatch' || b === 'mismatch') return 'mismatch';
  if (a === 'indeterminate' || b === 'indeterminate') return 'indeterminate';
  return 'match';
}

/** 요청 축이 구체값일 때, 패턴 축이 그것을 덮는가. */
function coversRoleAxis(pattern: RoleScope, request: RoleScope, ctx: ResourceScopeContext): ScopeMatch {
  if (pattern.kind === 'any') return 'match';
  if (request.kind === 'any') return 'mismatch'; // 요청이 축 전체면 콕집기 패턴은 덮지 못한다
  if (pattern.kind === 'absent') return request.kind === 'absent' ? 'match' : 'mismatch';
  if (request.kind === 'absent') return 'mismatch';
  const wanted = pattern.kind === 'actor-role' ? ctx.roleName : pattern.value;
  if (wanted === null) return 'mismatch'; // 미배정 actor — 이 패턴은 아무것도 안 준다
  return request.kind === 'literal' && request.value === wanted ? 'match' : 'mismatch';
}

function coversTeamAxis(pattern: TeamScope, request: TeamScope, ctx: ResourceScopeContext): ScopeMatch {
  if (pattern.kind === 'any') return 'match';
  if (request.kind === 'any') return 'mismatch';
  if (pattern.kind === 'absent') return request.kind === 'absent' ? 'match' : 'mismatch';
  if (request.kind === 'absent') return 'mismatch';
  if (request.kind !== 'literal') return 'mismatch'; // 요청에 변수는 올 수 없다

  if (pattern.kind === 'role-teams') {
    if (ctx.roleTeamIds === undefined) return 'indeterminate'; // 미로드 — 2차로 이월
    return ctx.roleTeamIds.includes(request.value) ? 'match' : 'mismatch';
  }
  const wanted = pattern.kind === 'actor-team' ? ctx.teamId : pattern.value;
  if (wanted === null) return 'mismatch';
  return request.value === wanted ? 'match' : 'mismatch';
}

function coversUserAxis(pattern: UserScope, request: UserScope, ctx: ResourceScopeContext): ScopeMatch {
  if (pattern.kind === 'any') return 'match';
  if (request.kind === 'any') return 'mismatch';
  if (pattern.kind === 'absent') return request.kind === 'absent' ? 'match' : 'mismatch';
  if (request.kind === 'absent') return 'mismatch';
  const wanted = pattern.kind === 'actor-user' ? ctx.userId : pattern.value;
  return request.kind === 'literal' && request.value === wanted ? 'match' : 'mismatch';
}

/**
 * path 포함 판정 — 자릿수가 다르면 무매치다.
 *
 * 자릿수를 고정으로 두는 이유: `doc/7`이 `doc/7/42`를 덮게 하면 "상위 경로가 하위를 덮는다"는
 * 규칙이 생기고, 그때부터 패턴 하나가 어디까지 덮는지 사람이 눈으로 검토할 수 없게 된다.
 * 넓게 주려면 슬롯에 `*`를 명시한다.
 */
function coversPath(pattern: readonly string[], request: readonly string[]): ScopeMatch {
  if (pattern.length !== request.length) return 'mismatch';
  for (let i = 0; i < pattern.length; i += 1) {
    const p = pattern[i] as string;
    const r = request[i] as string;
    if (p === '*') continue;
    if (r === '*') return 'mismatch'; // 요청이 미결이면 콕집기 패턴은 덮지 못한다
    if (p !== r) return 'mismatch';
  }
  return 'match';
}

function coversParsed(pattern: ParsedResourceName, request: ParsedResourceName, ctx: ResourceScopeContext): ScopeMatch {
  if (pattern.domain !== request.domain) return 'mismatch';
  return and(
    and(coversRoleAxis(pattern.role, request.role, ctx), coversTeamAxis(pattern.team, request.team, ctx)),
    and(coversUserAxis(pattern.user, request.user, ctx), coversPath(pattern.path, request.path)),
  );
}

/** 요청 주소를 덮는 패턴이 있는가 — `indeterminate`면 판정 보류(호출자가 해석). */
export function coversResourceName(
  patterns: readonly string[],
  resource: string,
  ctx: ResourceScopeContext,
): ScopeMatch {
  const request = parseResourceName(resource);
  if (!request) return 'mismatch';

  let best: ScopeMatch = 'mismatch';
  for (const value of patterns) {
    if (value === RESOURCE_FULL_WILDCARD) return 'match';
    const pattern = parseResourceName(value);
    if (!pattern) continue; // 파싱 실패 패턴은 무매치 — 안전 기본값
    const result = coversParsed(pattern, request, ctx);
    if (result === 'match') return 'match';
    if (result === 'indeterminate') best = 'indeterminate';
  }
  return best;
}

// ── 겹침(∩ ≠ ∅) ─────────────────────────────────────────────────────

function overlapsAxis(patternAny: boolean, requestAny: boolean, covers: () => ScopeMatch): ScopeMatch {
  if (patternAny || requestAny) return 'match';
  return covers();
}

function overlapsParsed(
  pattern: ParsedResourceName,
  request: ParsedResourceName,
  ctx: ResourceScopeContext,
): ScopeMatch {
  if (pattern.domain !== request.domain) return 'mismatch';

  const role = overlapsAxis(pattern.role.kind === 'any', request.role.kind === 'any', () =>
    coversRoleAxis(pattern.role, request.role, ctx),
  );
  const team = overlapsAxis(pattern.team.kind === 'any', request.team.kind === 'any', () =>
    coversTeamAxis(pattern.team, request.team, ctx),
  );
  const user = overlapsAxis(pattern.user.kind === 'any', request.user.kind === 'any', () =>
    coversUserAxis(pattern.user, request.user, ctx),
  );

  if (pattern.path.length !== request.path.length) return 'mismatch';
  let path: ScopeMatch = 'match';
  for (let i = 0; i < pattern.path.length; i += 1) {
    const p = pattern.path[i] as string;
    const r = request.path[i] as string;
    if (p === '*' || r === '*') continue; // 어느 쪽이든 전체면 교집합은 존재한다
    if (p !== r) {
      path = 'mismatch';
      break;
    }
  }

  return and(and(role, team), and(user, path));
}

/** 요청 주소와 교집합이 있는 패턴이 있는가 — `indeterminate`면 판정 보류(호출자가 해석). */
export function overlapsResourceName(
  patterns: readonly string[],
  resource: string,
  ctx: ResourceScopeContext,
): ScopeMatch {
  const request = parseResourceName(resource);
  if (!request) return 'mismatch';

  let best: ScopeMatch = 'mismatch';
  for (const value of patterns) {
    if (value === RESOURCE_FULL_WILDCARD) return 'match';
    const pattern = parseResourceName(value);
    if (!pattern) continue;
    const result = overlapsParsed(pattern, request, ctx);
    if (result === 'match') return 'match';
    if (result === 'indeterminate') best = 'indeterminate';
  }
  return best;
}
