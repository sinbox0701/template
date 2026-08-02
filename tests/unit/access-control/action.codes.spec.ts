import {
  ACTION_AREAS,
  ACTION_CODES,
  isRegisteredAction,
  isValidActionPattern,
  RESOURCE_KINDS,
} from '@/lib/access-control';

/**
 * append-only 동결 스냅샷 — 레지스트리는 이 목록의 superset이어야 한다.
 * 코드 추가는 자유지만, 여기 있는 코드를 rename/삭제하면 이 테스트가 깨진다 —
 * 저장된 정책 문서가 문자열로 물고 있는 코드를 지우는 사고를 막는 마지막 선이다.
 * (이 목록 자체를 수정하는 것은 "저장된 정책을 마이그레이션했다"는 명시적 선언으로만 허용)
 */
const FROZEN_V1_CODES = [
  // 부착/회수 — 축이 곧 영역
  'user:attach_policy',
  'user:detach_policy',
  'team:attach_policy',
  'team:detach_policy',
  'role:attach_policy',
  'role:detach_policy',
  // 세팅 관리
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
  // 개발용 더미
  'project:read',
  'project:update',
  'document:read',
  'document:update',
] as const;

describe('ACTION_CODES 레지스트리', () => {
  it('append-only — v1 동결 목록의 superset이어야 한다 (rename/삭제 금지)', () => {
    expect(ACTION_CODES).toEqual(expect.arrayContaining([...FROZEN_V1_CODES]));
  });

  it('모든 코드는 `영역:동사` 형식이다', () => {
    for (const code of ACTION_CODES) {
      expect(code).toMatch(/^[a-z][a-z0-9_]*:[a-z][a-z0-9_]*$/);
    }
  });

  it('중복 코드가 없다', () => {
    expect(new Set(ACTION_CODES).size).toBe(ACTION_CODES.length);
  });

  it('ACTION_AREAS는 코드의 영역부를 정확히 담는다', () => {
    expect(ACTION_AREAS.has('project')).toBe(true);
    expect(ACTION_AREAS.has('user')).toBe(true);
    expect(ACTION_AREAS.has('attach_policy')).toBe(false); // 동사부는 영역이 아니다
  });

  /**
   * `@Requires(action)`이 1인자로 성립하는 근거 — 가드가 액션 영역을 그대로 `res:<kind>/*`로 쓴다.
   * 이 대응이 깨지면 존재하지 않는 kind를 가리켜 1차 판정이 어떤 문장과도 매치되지 않는다
   * (액션 영역을 도메인 이름으로 짓는 순간 깨진다 — 컴파일 타임 단언과 이중 방어).
   */
  it('모든 액션 영역은 등록된 리소스 종류다 — @Requires 1인자화의 전제', () => {
    const kinds = new Set<string>(RESOURCE_KINDS);
    const orphans = [...ACTION_AREAS].filter((area) => !kinds.has(area));
    expect(orphans).toEqual([]);
  });
});

describe('isRegisteredAction', () => {
  it('등록된 코드만 참', () => {
    expect(isRegisteredAction('project:read')).toBe(true);
    expect(isRegisteredAction('project:nope')).toBe(false);
    expect(isRegisteredAction('project:*')).toBe(false); // 와일드카드는 코드가 아니다
  });
});

describe('isValidActionPattern (정책 문서 actions 항목 검증)', () => {
  it.each([
    ['*', true], // 전체 와일드카드
    ['project:*', true], // 등록된 영역의 와일드카드
    ['project:read', true], // 정확 코드
    ['projec:*', false], // 미등록 영역 오타 — 조용히 죽는 패턴이므로 저장 거부
    ['project:nope', false], // 미등록 코드
    ['PROJECT:*', false], // 대문자 불허
    ['project:', false],
    [':read', false],
    ['project', false], // 영역만으로는 불가
  ])('%s → %s', (pattern, expected) => {
    expect(isValidActionPattern(pattern)).toBe(expected);
  });
});

describe('RESOURCE_KINDS (append-only)', () => {
  /** v1 동결 — 정책 문서의 `res:<kind>/…`에 문자열로 박히므로 rename·삭제는 저장된 부여를 죽인다. */
  const FROZEN_V1_KINDS = ['user', 'policy', 'attachment', 'team', 'role', 'project', 'document'];

  it('동결 목록을 모두 포함한다 (추가는 자유, 제거·rename은 금지)', () => {
    for (const kind of FROZEN_V1_KINDS) {
      expect(RESOURCE_KINDS).toContain(kind);
    }
  });

  it('중복이 없다', () => {
    expect(new Set(RESOURCE_KINDS).size).toBe(RESOURCE_KINDS.length);
  });
});
