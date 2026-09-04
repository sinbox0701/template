/**
 * 리소스 주소 문법 — 타입·파서·조립기.
 *
 * `res:{domain}:{role}:{team}:{user}:{path}` — 콜론 5분할 고정. 앞 4자리는 엔진 공통 문법이고
 * path만 도메인 자율이다.
 *
 *   res:project::{team_id}:{user_id}:project/42   내 팀에서 내가 소유한 프로젝트 42
 *   res:project::10:1001:project/42               팀 10, 유저 1001 소유의 프로젝트 42 (실물 주소)
 *   res:doc:blue:::guide/7                        역할 blue가 직접 소유한 가이드 7 (팀·유저 축 없음)
 *   res:netmap::::node/9                          소유 축이 전혀 없는 전역 리소스 (빈칸 3개)
 *   res:project/42                                짧은 형태 — 위 전역 리소스의 설탕 문법
 *
 * ## 왜 소유권을 주소로 올렸나
 *
 * 이전 세대는 리소스를 `res:<종류>/<번호>` 2슬롯으로만 쓰고, "누구 것인가"는 condition의
 * `owner_team_id: ${actor.team_id}` 같은 키로 판정했다. 그 구조의 문제는 **소유 판정이
 * 실물 로드에 묶인다**는 것이다 — 목록 조회처럼 실물이 N개인 경로에서는 정책을 쿼리 조건으로
 * 내릴 수가 없어 건별 검사로 되돌아간다.
 *
 * 소유 축을 주소 슬롯으로 올리면 판정이 **문자열 대조**로 끝나고, 같은 패턴을 그대로
 * WHERE 절로 컴파일할 수 있다. condition에는 실물과 무관한 조건(시간 창 등)만 남는다.
 *
 * ## 슬롯 값
 *
 * | 값 | 뜻 |
 * | --- | --- |
 * | 리터럴 | role은 **이름**(`blue`), team·user는 **양의 정수 id** |
 * | 변수 | `{role_name}`(내 역할) · `{team_id}`(내 팀) · `{role_teams}`(내 역할의 팀들 — team 자리 전용) · `{user_id}`(본인) |
 * | `*` | 그 축 전부 — 축이 없는 리소스(빈칸)까지 커버한다(축 무관심) |
 * | 빈칸 | 그 축 자체가 없는 리소스만 (전역 리소스) |
 *
 * **role 축만 값이 이름인 이유.** 역할은 환경을 건너 같은 뜻이라(`blue`는 어느 배포에서나
 * `blue`) 정책이 스냅샷으로 이식된다 — id로 박으면 다른 환경의 다른 역할을 조용히 가리킨다.
 * team·user는 환경마다 새로 생겨 이식 대상이 아니므로 id를 유지한다.
 *
 * path에는 변수도 부분 글롭도 없다 — 세그먼트는 리터럴 아니면 통짜 `*`뿐이다.
 * `doc/*x`처럼 부분 글롭을 허용하면 패턴 포함관계 계산이 정규식 문제로 번지고, 그 순간
 * "이 패턴이 저 패턴을 덮는가"를 사람이 검토할 수 없게 된다.
 */

/**
 * **요청 주소** 타입 — 조립기(`formatResourceName`)를 통과한 문자열만 이 타입이 된다.
 *
 * 브랜드를 다는 이유: 판정 함수가 `string`을 받으면 도메인이 주소를 **손으로 써서** 넘길 수 있고,
 * 그때 조립기의 검증이 통째로 건너뛰어진다. 손조립이 만드는 사고는 전부 **런타임에 조용히** 난다:
 *
 * | 손조립 실수 | 결과 |
 * | --- | --- |
 * | 슬롯 자릿수 누락 (`res:project:42`) | 어떤 패턴과도 안 맞아 **전면 403** — 정상 리소스가 무증상 거부 |
 * | 실물 자리에 `*` (`.../project/*`) | 요청이 "미결" 토큰을 갖게 되어 **콕집기 deny를 빠져나간다** |
 * | 대문자 (`.../Project/42`) | 매칭이 `===`라 **콕집기 deny가 조용히 죽는다**(fail-open) |
 *
 * 조립기는 셋 다 던져서 막는다. 브랜드는 **그 조립기를 건너뛸 수 없게** 한다 — 손으로 쓴 리터럴은
 * 컴파일이 안 되고, 우회하려면 `as ResourceName` 캐스트를 명시해야 해서 grep과 리뷰에 걸린다.
 *
 * 정책 문서의 `resources[]`는 이 타입이 아니다. 그쪽은 변수·와일드카드를 담는 **패턴**이고
 * 저장 관문(policy.schema)이 따로 검증한다. 브랜드는 **요청 쪽에만** 붙는다.
 */
export type ResourceName = string & { readonly __resourceName: unique symbol };

/** 전권 표현용 전체 와일드카드. **정책 문서의 resources 항목에서만** 유효하다(요청 주소가 아니다). */
export const RESOURCE_FULL_WILDCARD = 'res:*';

const DOMAIN_PATTERN = /^[a-z][a-z0-9_]*$/;
const ROLE_NAME_PATTERN = /^[a-z][a-z0-9_-]*$/;
const LITERAL_ID_PATTERN = /^[1-9]\d*$/;
const PATH_TYPE_PATTERN = /^[a-z][a-z0-9_]*$/;

/**
 * path 슬롯 문법 — 소문자 값 또는 통짜 `*`.
 *
 * **소문자만 허용한다 — 매칭이 대소문자를 가리기(`===`) 때문**이다. 대문자를 허용하면 같은
 * 논리값의 두 표기가 서로 다른 주소가 되어, 한쪽을 콕집은 deny가 다른 표기 앞에서 조용히 죽는다.
 */
const PATH_SLOT_PATTERN = /^([a-z0-9][a-z0-9_-]*|\*)$/;

/** 실물 슬롯 문법 — `PATH_SLOT_PATTERN`에서 `*`를 뺀 것. 실물 주소에 미결 토큰은 금지다. */
const CONCRETE_SLOT_PATTERN = /^[a-z0-9][a-z0-9_-]*$/;

// ── 스코프 슬롯 ──────────────────────────────────────────────────────

/** role 자리 값 — 리터럴 이름 | `{role_name}` | `*` | 빈칸. */
export type RoleScope =
  | { kind: 'literal'; value: string }
  | { kind: 'actor-role' }
  | { kind: 'any' }
  | { kind: 'absent' };

/** team 자리 값 — 리터럴 id | `{team_id}` | `{role_teams}` | `*` | 빈칸. */
export type TeamScope =
  | { kind: 'literal'; value: string }
  | { kind: 'actor-team' }
  | { kind: 'role-teams' }
  | { kind: 'any' }
  | { kind: 'absent' };

/** user 자리 값 — 리터럴 id | `{user_id}` | `*` | 빈칸. */
export type UserScope =
  | { kind: 'literal'; value: string }
  | { kind: 'actor-user' }
  | { kind: 'any' }
  | { kind: 'absent' };

/**
 * 파싱된 주소. 정책 패턴(변수 허용)과 요청 주소(리터럴·`*`·빈칸만) 모두 이 모양이다 —
 * 요청 쪽에 변수가 들어오는 것은 매처가 거부한다.
 */
export interface ParsedResourceName {
  domain: string;
  role: RoleScope;
  team: TeamScope;
  user: UserScope;
  /** path 세그먼트 — `[0]`은 항상 리소스 타입, 이후는 슬롯 값(리터럴 | `*`). */
  path: readonly string[];
}

function parseRoleScope(raw: string): RoleScope | null {
  if (raw === '') return { kind: 'absent' };
  if (raw === '*') return { kind: 'any' };
  if (raw === '{role_name}') return { kind: 'actor-role' };
  if (ROLE_NAME_PATTERN.test(raw)) return { kind: 'literal', value: raw };
  return null;
}

function parseTeamScope(raw: string): TeamScope | null {
  if (raw === '') return { kind: 'absent' };
  if (raw === '*') return { kind: 'any' };
  if (raw === '{team_id}') return { kind: 'actor-team' };
  if (raw === '{role_teams}') return { kind: 'role-teams' };
  if (LITERAL_ID_PATTERN.test(raw)) return { kind: 'literal', value: raw };
  return null;
}

function parseUserScope(raw: string): UserScope | null {
  if (raw === '') return { kind: 'absent' };
  if (raw === '*') return { kind: 'any' };
  if (raw === '{user_id}') return { kind: 'actor-user' };
  if (LITERAL_ID_PATTERN.test(raw)) return { kind: 'literal', value: raw };
  return null;
}

function parsePath(raw: string): readonly string[] | null {
  const path = raw.split('/');
  const type = path[0];
  if (type === undefined || !PATH_TYPE_PATTERN.test(type)) return null;
  for (const slot of path.slice(1)) {
    if (!PATH_SLOT_PATTERN.test(slot)) return null;
  }
  return path;
}

/**
 * 주소 파싱. 형식이 어긋나면 null — 매처는 null을 무매치로 취급한다(안전 기본값).
 * `res:*`(전체 와일드카드)는 이 함수의 대상이 아니다 — 호출자가 먼저 분기한다.
 *
 * 짧은 형태 `res:<타입>/<번호|*>`는 소유 축이 없는 전역 리소스의 설탕 문법이다 —
 * `res:<타입>::::<타입>/<번호>`와 같은 뜻으로 펼친다. 축이 필요 없는 리소스까지
 * 빈칸 셋을 쓰게 하면 읽기만 나빠진다.
 */
export function parseResourceName(value: string): ParsedResourceName | null {
  const parts = value.split(':');

  // 짧은 형태 — `res:<타입>/<번호|*>`
  if (parts.length === 2) {
    const path = parsePath(parts[1] as string);
    if (!path || path.length !== 2) return null;
    return {
      domain: path[0] as string,
      role: { kind: 'absent' },
      team: { kind: 'absent' },
      user: { kind: 'absent' },
      path,
    };
  }

  // 긴 형태 — path에 콜론이 들어가면 조각이 6개를 넘는다(문법 위반 → 무매치).
  if (parts.length !== 6 || parts[0] !== 'res') return null;
  const [, domain, roleRaw, teamRaw, userRaw, pathRaw] = parts as [string, string, string, string, string, string];

  if (!DOMAIN_PATTERN.test(domain)) return null;
  const role = parseRoleScope(roleRaw);
  const team = parseTeamScope(teamRaw);
  const user = parseUserScope(userRaw);
  if (!role || !team || !user) return null;

  const path = parsePath(pathRaw);
  if (!path) return null;

  return { domain, role, team, user, path };
}

// ── 조립기 ──────────────────────────────────────────────────────────

/** 실물 주소 조립 성분. 소유 축이 없으면 null을 넘긴다(빈칸이 된다). */
export interface ResourceNameParts {
  domain: string;
  /** 소유 역할 이름. 축이 없으면 null. */
  roleName?: string | null;
  /** 소유 팀 id. 축이 없으면 null. */
  teamId?: number | null;
  /** 소유 계정 id. 축이 없으면 null. */
  userId?: number | null;
  /** `[0]`은 리소스 타입, 이후는 실물 슬롯 값. 미결 토큰(`*`)은 허용하지 않는다. */
  path: readonly (string | number)[];
}

/** 조립 성분이 문법을 어겼을 때 던진다 — 조용히 잘못된 주소를 만드는 것보다 낫다. */
export class InvalidResourceNameError extends Error {
  constructor(message: string) {
    super(`잘못된 리소스 주소 성분입니다: ${message}`);
    this.name = 'InvalidResourceNameError';
  }
}

/**
 * **실물** 주소 조립 — 2차 판정·감사 로그용.
 *
 * 성분을 검증하고 위반 시 즉시 던진다. 조용히 문자열을 만들면 안 되는 이유:
 * - 데이터에 `*`가 실려 오면 요청 주소에 "미결" 토큰이 섞여 **그 자리를 콕집은 deny를
 *   빠져나간다** — covers는 요청의 `*`를 패턴의 `*`로만 덮으므로 실물 하나를 겨눈 금지문이
 *   통째로 소멸한다. allow 쪽은 같은 이유로 **덜** 발동하니(fail-closed) 위험한 방향은 deny뿐이다.
 * - `/`·`:` 등 구분자가 섞이면 자릿수가 깨져 정상 리소스가 **무증상 전면 거부**된다.
 * - 문법 밖의 값(대문자·UUID)은 파싱 실패로 이어져 전면 403이 되므로, 도메인 구현 오류를
 *   조기에 드러내는 편이 낫다.
 */
export function formatResourceName(parts: ResourceNameParts): ResourceName {
  const { domain, roleName = null, teamId = null, userId = null, path } = parts;

  if (!DOMAIN_PATTERN.test(domain)) {
    throw new InvalidResourceNameError(`domain '${domain}'은 소문자로 시작하는 식별자여야 합니다.`);
  }
  if (roleName !== null && !ROLE_NAME_PATTERN.test(roleName)) {
    throw new InvalidResourceNameError(`role '${roleName}'은 소문자 이름이어야 합니다.`);
  }
  if (teamId !== null && !Number.isInteger(teamId)) {
    throw new InvalidResourceNameError(`team '${String(teamId)}'은 정수여야 합니다.`);
  }
  if (userId !== null && !Number.isInteger(userId)) {
    throw new InvalidResourceNameError(`user '${String(userId)}'은 정수여야 합니다.`);
  }

  const type = path[0];
  if (type === undefined || !PATH_TYPE_PATTERN.test(String(type))) {
    throw new InvalidResourceNameError('path의 첫 세그먼트는 리소스 타입이어야 합니다.');
  }
  const segments = path.map(String);
  for (const slot of segments.slice(1)) {
    if (!CONCRETE_SLOT_PATTERN.test(slot)) {
      throw new InvalidResourceNameError(
        `path 슬롯 '${slot}'이 실물 값이 아닙니다 — 와일드카드·대문자·구분자는 실물 주소에 올 수 없습니다.`,
      );
    }
  }

  const role = roleName ?? '';
  const team = teamId === null ? '' : String(teamId);
  const user = userId === null ? '' : String(userId);
  return `res:${domain}:${role}:${team}:${user}:${segments.join('/')}` as ResourceName;
}

/**
 * **종류 단위** 주소 조립 — 1차 판정(가드)용. 실물을 아직 안 읽었을 때 쓴다.
 *
 * 소유 축은 전부 `*`(축 무관심)이고 타입 뒤 슬롯도 `*`다. 1차에서 이 주소는 넓게 겹치므로
 * allow는 관대하게 발동하고, 콕집기 deny는 covers가 성립하지 않아 2차로 보류된다.
 */
export function anyOfType(domain: string, type: string): ResourceName {
  if (!DOMAIN_PATTERN.test(domain)) {
    throw new InvalidResourceNameError(`domain '${domain}'은 소문자로 시작하는 식별자여야 합니다.`);
  }
  if (!PATH_TYPE_PATTERN.test(type)) {
    throw new InvalidResourceNameError(`type '${type}'은 소문자로 시작하는 식별자여야 합니다.`);
  }
  return `res:${domain}:*:*:*:${type}/*` as ResourceName;
}
