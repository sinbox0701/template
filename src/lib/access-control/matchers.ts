import { PolicyCondition } from './policy.schema';
import { PolicyActor, ResourceAttributes, TargetAttributes } from './policy-actor.type';

/**
 * statement 매처 3종 — 발동 검사(actions/resources/condition 3연속 대조)의 재료.
 *
 * 모두 **세그먼트 단위 매칭**이다. `:`(액션) · `/`(리소스) 경계를 정확히 지키며
 * prefix 문자열 매칭을 쓰지 않는다 — `project:*`가 `projector:read`에, `res:project/*`가
 * `res:projectx/1`에 매치되는 오염을 구조적으로 차단한다.
 */

// ── action ──────────────────────────────────────────────────────────

/** 요청 액션(정확 코드)이 패턴 하나와 매치되나 — 정확 일치 | `영역:*` | `*`. */
export function matchesActionPattern(pattern: string, action: string): boolean {
  if (pattern === '*') return true;
  if (pattern.endsWith(':*')) {
    const patternArea = pattern.slice(0, -2);
    const separator = action.indexOf(':');
    if (separator < 0) return false;
    return action.slice(0, separator) === patternArea; // 세그먼트 비교 — startsWith 금지
  }
  return pattern === action;
}

/** statement의 actions 목록 중 하나라도 요청 액션과 매치되나. */
export function matchesAction(patterns: readonly string[], action: string): boolean {
  return patterns.some((pattern) => matchesActionPattern(pattern, action));
}

// ── resource ────────────────────────────────────────────────────────

interface ParsedResource {
  kind: string; // '*' = 전체
  id: string; // '*' = 종류 전체
}

/** `res:*` | `res:<종류>/<번호|*>` 파싱. 형식이 어긋나면 null(무매치 처리 — 안전 기본값). */
export function parseResource(value: string): ParsedResource | null {
  if (value === 'res:*') return { kind: '*', id: '*' };
  const match = /^res:([a-z][a-z0-9_]*)\/([1-9]\d*|\*)$/.exec(value);
  if (!match) return null;
  return { kind: match[1] as string, id: match[2] as string };
}

/** 세그먼트 a가 b를 포함하는가 ('*'는 전체 집합). */
function segmentCovers(a: string, b: string): boolean {
  return a === '*' || a === b;
}

/**
 * 패턴이 요청 리소스를 **완전 포함(⊇)** 하는가.
 *
 * 요청이 와일드카드(1차 판정의 종류 단위 `res:project/*`)일 때, 번호 콕집기 패턴
 * (`res:project/7`)은 부분 겹침일 뿐 포함이 아니므로 false다.
 */
export function coversResource(patterns: readonly string[], resource: string): boolean {
  const request = parseResource(resource);
  if (!request) return false;
  return patterns.some((value) => {
    const pattern = parseResource(value);
    return !!pattern && segmentCovers(pattern.kind, request.kind) && segmentCovers(pattern.id, request.id);
  });
}

/**
 * 패턴과 요청 리소스의 **교집합이 존재(∩ ≠ ∅)** 하는가.
 *
 * covers와의 구분이 필요한 이유 — 1차 판정(요청이 종류 단위)에서:
 * - allow는 관대하게: 겹치기만 하면 발동 후보 (2차라면 허용될 것을 미리 거부하지 않는다)
 * - deny는 보수적으로: 요청 전체를 포함(covers)할 때만 확정, 콕집기 deny는 2차로 보류
 * 2차 판정(요청이 구체 번호)에서는 covers == overlaps로 수렴한다.
 */
export function overlapsResource(patterns: readonly string[], resource: string): boolean {
  const request = parseResource(resource);
  if (!request) return false;
  return patterns.some((value) => {
    const pattern = parseResource(value);
    if (!pattern) return false;
    const kindOverlap = pattern.kind === '*' || request.kind === '*' || pattern.kind === request.kind;
    const idOverlap = pattern.id === '*' || request.id === '*' || pattern.id === request.id;
    return kindOverlap && idOverlap;
  });
}

// ── condition ───────────────────────────────────────────────────────

/**
 * condition 판정의 3값 결과.
 * - `match`         : 모든 키가 참
 * - `mismatch`      : 어느 한 키라도 거짓 확정
 * - `indeterminate` : 거짓은 없지만 대조값이 없어 판정 불가(1차 — 실물 미로드).
 *   처리 규칙은 evaluator 소관: 조건부 allow는 발동(관대), 조건부 deny는 보류(2차로 이월).
 */
export type ConditionMatchResult = 'match' | 'mismatch' | 'indeterminate';

export interface ConditionContext {
  actor: PolicyActor;
  /** 2차에서만 채워진다. 1차는 undefined → owner_* 키는 미결. */
  resource?: ResourceAttributes;
  /** 행위 대상 사람이 있는 액션(부착 등)에서만 채워진다. */
  target?: TargetAttributes;
}

/** `${actor.*}` 치환. 치환 재료가 null(미배정)이면 null — 대조 시 불일치로 취급된다. */
function substitute(value: string, actor: PolicyActor): string | null {
  if (value === '${actor.user_id}') return String(actor.userId);
  if (value === '${actor.team_id}') return actor.teamId === null ? null : String(actor.teamId);
  if (value === '${actor.role_id}') return actor.roleId === null ? null : String(actor.roleId);
  return value; // 리터럴 값
}

/**
 * 단일 키 대조 — 기대값(단일 또는 배열=OR)과 실측값을 문자열로 비교(`==`만, 연산자 없음).
 *
 * ⚠️ `undefined`와 `null`은 다르다: undefined = "실물 미로드(1차) — 미결", null = "실물을
 * 로드했는데 값이 확정적으로 없음(예: 소속팀 미배정)" — 미결은 관대 발동(allow)으로 흐르므로,
 * 2차에서 없음을 undefined로 흘리면 조건부 위임이 전면 통과하는 구멍이 된다. 없음은 mismatch다.
 */
function matchKey(
  expected: string | string[],
  actual: number | string | null | undefined,
  actor: PolicyActor,
): ConditionMatchResult {
  if (actual === undefined) return 'indeterminate'; // 실물 미로드 — 판정 재료 없음
  if (actual === null) return 'mismatch'; // 실물 확인 결과 값 없음 — 어떤 기대값과도 불일치 확정
  const candidates = (Array.isArray(expected) ? expected : [expected]).map((value) => substitute(value, actor));
  return candidates.some((candidate) => candidate !== null && candidate === String(actual)) ? 'match' : 'mismatch';
}

/**
 * condition 전체 판정. 키가 여럿이면 AND — 하나라도 mismatch면 mismatch,
 * mismatch 없이 미결이 하나라도 있으면 indeterminate, 전부 match면 match.
 * condition이 없으면(undefined) 무조건 match(발동)다.
 */
export function matchCondition(
  condition: PolicyCondition | undefined,
  context: ConditionContext,
): ConditionMatchResult {
  if (!condition) return 'match';

  const results: ConditionMatchResult[] = [];
  if (condition.owner_team_id !== undefined) {
    results.push(matchKey(condition.owner_team_id, context.resource?.ownerTeamId, context.actor));
  }
  if (condition.owner_role_id !== undefined) {
    results.push(matchKey(condition.owner_role_id, context.resource?.ownerRoleId, context.actor));
  }
  if (condition['target.team_id'] !== undefined) {
    results.push(matchKey(condition['target.team_id'], context.target?.teamId, context.actor));
  }
  if (condition['target.user_id'] !== undefined) {
    results.push(matchKey(condition['target.user_id'], context.target?.userId, context.actor));
  }

  if (results.includes('mismatch')) return 'mismatch';
  if (results.includes('indeterminate')) return 'indeterminate';
  return 'match';
}
