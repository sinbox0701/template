/**
 * 액션 코드 레지스트리 — `영역:동사` 형식의 살아있는 목록.
 *
 * ⚠️ **영역은 판정 대상(`ResourceKind`)이다 — 도메인 이름이 아니다.** 이게 `@Requires`가
 * 액션 하나만 받고도 `res:<kind>/*`를 유도할 수 있는 근거다. 관리 API라고 `identity:manage_user`처럼
 * 도메인 축으로 지으면 영역(`identity`)이 종류가 아니게 되어 유도가 깨진다 — 대상 기준(`user:manage`)
 * 으로 지을 것. 아래 `ActionAreaIsResourceKind` 타입 단언이 컴파일 시점에 이를 강제한다.
 *
 * ⚠️ **추가만 허용 — 이름 변경·삭제 금지.** 코드는 저장된 정책 문서(policy.document)에
 * 문자열로 박히므로 rename하면 기존 정책이 조용히 죽는다. append-only 규칙은
 * 유닛 테스트가 동결 스냅샷 superset 검증으로 강제한다.
 *
 * identity 관리 코드 외(project/document)는 엔진 개발·검산용 더미다 — 도메인 배선 시
 * 실코드로 승격/확장한다.
 */
export const ACTION_CODES = [
  // 권한 부착/회수. user 축은 팀장 위임(target 조건), team(천장)/role(역할) 축은
  // 구조 부여라 별도 코드 — 부여 범위가 다른 액션을 한 코드로 뭉치면 위임이 곧 root가 된다.
  'user:attach_policy',
  'user:detach_policy',
  'team:attach_policy',
  'team:detach_policy',
  'role:attach_policy',
  'role:detach_policy',
  // 세팅 화면 관리(계정/팀/역할/정책/부착). 부여는 관리 팀 천장 + 전권/관리 정책으로.
  'user:read',
  'user:manage',
  'team:read',
  'team:manage',
  'role:read',
  'role:manage',
  'policy:read',
  'policy:manage',
  'attachment:read',
  'attachment:manage',
  // ── 이하 개발용 더미 (일반 리소스 예시 어휘 — 소유 축 시연용) ──
  'project:read',
  'project:update',
  'document:read',
  'document:update',
] as const;

export type ActionCode = (typeof ACTION_CODES)[number];

/** 레지스트리에 등록된 영역(`project` 등) 집합. `영역:*` 와일드카드 검증에 쓴다. */
export const ACTION_AREAS: ReadonlySet<string> = new Set(ACTION_CODES.map((code) => code.split(':')[0] as string));

/** 정확히 등록된 액션 코드인가. */
export function isRegisteredAction(code: string): code is ActionCode {
  return (ACTION_CODES as readonly string[]).includes(code);
}

/**
 * 정책 문서의 `actions` 항목으로 유효한 패턴인가 — 등록 코드 | `영역:*`(등록된 영역만) | `*`.
 * 미등록 영역의 와일드카드(`projec:*` 같은 오타)는 어떤 요청과도 매치되지 않은 채
 * 조용히 죽으므로 저장 시점에 거부한다.
 */
export function isValidActionPattern(pattern: string): boolean {
  if (pattern === '*') return true;
  const wildcard = /^([a-z][a-z0-9_]*):\*$/.exec(pattern);
  if (wildcard) return ACTION_AREAS.has(wildcard[1] as string);
  return isRegisteredAction(pattern);
}

/**
 * 리소스 종류(kind) 레지스트리 — `res:<kind>/<id>` 주소의 어휘이자 **액션 코드의 영역**.
 *
 * 액션 코드처럼 **정책 문서에 문자열로 박히므로 추가만 허용**한다(rename·삭제 금지).
 * 새 액션을 만들 때 영역이 여기 없으면 먼저 kind부터 등록할 것 — 그 대응이 깨지면
 * `@Requires`가 대상을 유도할 수 없다(아래 `ActionAreaIsResourceKind` 참조).
 */
export const RESOURCE_KINDS = [
  // identity 관리 리소스 (CRUD 라우트의 1차 판정 kind)
  'user',
  'policy',
  'attachment',
  // 부착 판정의 대상 축 (principal 3축) 겸 identity 구조 리소스
  'team',
  'role',
  // 개발용 더미 — 일반(팀 소유) 리소스 예시
  'project',
  'document',
] as const;

export type ResourceKind = (typeof RESOURCE_KINDS)[number];

/**
 * **불변식: 모든 액션 영역은 등록된 리소스 종류다.** 이게 깨지면 `@Requires(action)`이
 * `res:<영역>/*`로 유도한 주소가 존재하지 않는 kind를 가리켜, 1차 판정이 어떤 정책 문장과도
 * 매치되지 않은 채 조용히 거부되거나 엉뚱하게 통과한다.
 *
 * 액션 영역을 도메인 이름으로 짓는 순간(예: `identity:manage_user`) 이 대응이 깨진다.
 * 두 목록 다 컴파일 타임 상수라 **타입으로 잠근다** — 위반 시 `pnpm typecheck`가 실패한다.
 * (런타임 검사로 두면 이 파일을 타고 들어오는 모든 진입점이 module-init 예외로 동시에 죽어
 * 원인 지점이 가려지고, 정작 오류 위치는 알려주지 못한다.)
 */
type ActionAreaIsResourceKind = ActionCode extends `${ResourceKind}:${string}` ? true : never;
const _assertAreasAreResourceKinds: ActionAreaIsResourceKind = true;
void _assertAreasAreResourceKinds;

/**
 * **액션별 허용 조건 키** — 조건은 그 값을 2차 판정이 실제로 채워줄 때만 의미가 있다.
 * 채워지지 않는 키를 걸면 1차·2차 모두 미결로 흘러 **관대 발동**하고, "자기 팀만"으로 의도한
 * 문서가 무제한 권한이 된다. 저장 관문(policyDocumentSchema)이 이 표에 없는 조합을 400으로 거부한다.
 *
 * - 값이 `[]`인 액션: 조건부 부여 자체가 금지(2차 판정이 없는 관리 리소스).
 * - 목록에 없는 액션: 도메인이 2차 판정에서 `resource`(owner_*)를 채우는 일반 리소스로 보고 제한하지 않는다.
 *
 * 새 identity 액션을 추가하면 2차 판정이 무엇을 채우는지 확인해 이 표도 갱신할 것.
 */
export const ACTION_CONDITION_KEYS: Readonly<Partial<Record<ActionCode, readonly string[]>>> = {
  // 2차 판정 없음(소유 개념이 없는 관리·구조 리소스) — 조건 금지
  'team:read': [],
  'team:manage': [],
  'role:read': [],
  'role:manage': [],
  'policy:read': [],
  'policy:manage': [],
  'attachment:read': [],
  'attachment:manage': [],
  // 2차 판정이 **행위 대상 사람의 속성만** 채운다(target.*) — owner_* 는 채워지지 않는다
  'user:read': ['target.team_id', 'target.user_id'],
  'user:manage': ['target.team_id', 'target.user_id'],
  'user:attach_policy': ['target.team_id', 'target.user_id'],
  'user:detach_policy': ['target.team_id', 'target.user_id'],
  'team:attach_policy': [],
  'team:detach_policy': [],
  'role:attach_policy': [],
  'role:detach_policy': [],
};

/**
 * 조건 키 제한이 걸린 액션 목록 — 와일드카드(`*`·`영역:*`) 판정에 쓴다.
 * 키가 `ActionCode`로 잠겨 있으므로 이 목록도 등록된 코드만 담는다(오타는 컴파일 실패).
 */
export const CONDITION_RESTRICTED_ACTIONS = Object.keys(ACTION_CONDITION_KEYS) as ActionCode[];
