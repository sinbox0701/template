import {
  ConditionContext,
  coversResource,
  matchCondition,
  matchesAction,
  matchesActionPattern,
  overlapsResource,
  parseResource,
  PolicyActor,
} from '@/lib/access-control';

const actor: PolicyActor = { userId: 1001, teamId: 10, roleId: 2 };

describe('matchesActionPattern (세그먼트 단위)', () => {
  it.each([
    // [패턴, 요청 액션, 기대]
    ['*', 'project:update', true],
    ['project:*', 'project:update', true],
    ['project:update', 'project:update', true],
    ['project:update', 'project:read', false],
    ['project:*', 'projector:read', false], // 세그먼트 경계 — prefix 매칭 금지
    ['project:*', 'project', false], // 영역만 있는 비정상 요청
    ['document:*', 'document:update', true],
    ['user:attach_policy', 'user:attach_policy', true],
  ])('패턴 %s × 액션 %s → %s', (pattern, action, expected) => {
    expect(matchesActionPattern(pattern, action)).toBe(expected);
  });

  it('목록 매치는 OR — 하나라도 맞으면 참', () => {
    expect(matchesAction(['document:read', 'project:*'], 'project:update')).toBe(true);
    expect(matchesAction(['document:read', 'user:read'], 'project:update')).toBe(false);
  });
});

describe('parseResource', () => {
  it.each([
    ['res:*', { kind: '*', id: '*' }],
    ['res:project/*', { kind: 'project', id: '*' }],
    ['res:project/42', { kind: 'project', id: '42' }],
  ])('%s 파싱', (value, expected) => {
    expect(parseResource(value)).toEqual(expected);
  });

  it.each(['project/42', 'res:project', 'res:project/0', 'res:Project/1', 'res:project/1/2'])(
    '%s → null (무매치 안전)',
    (value) => {
      expect(parseResource(value)).toBeNull();
    },
  );
});

describe('coversResource vs overlapsResource', () => {
  it('2차(구체 번호 요청)에서는 covers == overlaps로 수렴한다', () => {
    for (const patterns of [['res:project/*'], ['res:*'], ['res:project/42'], ['res:project/7'], ['res:document/*']]) {
      expect(coversResource(patterns, 'res:project/42')).toBe(overlapsResource(patterns, 'res:project/42'));
    }
  });

  it.each([
    // [패턴, 요청, covers, overlaps]
    ['res:project/*', 'res:project/42', true, true],
    ['res:*', 'res:project/42', true, true],
    ['res:project/7', 'res:project/42', false, false], // 다른 번호
    ['res:project/*', 'res:projectx/1', false, false], // 세그먼트 경계 — prefix 매칭 금지
    ['res:document/*', 'res:project/42', false, false],
    // 1차 판정: 요청이 종류 단위(res:project/*)
    ['res:project/*', 'res:project/*', true, true],
    ['res:*', 'res:project/*', true, true],
    ['res:project/7', 'res:project/*', false, true], // 콕집기 — 부분 겹침: deny 보류/allow 관대의 근거
  ])('패턴 %s × 요청 %s → covers=%s overlaps=%s', (pattern, resource, covers, overlaps) => {
    expect(coversResource([pattern], resource)).toBe(covers);
    expect(overlapsResource([pattern], resource)).toBe(overlaps);
  });
});

describe('matchCondition (3값: match / mismatch / indeterminate)', () => {
  const withResource: ConditionContext = { actor, resource: { ownerTeamId: 10, ownerRoleId: 2 } };
  const firstPass: ConditionContext = { actor }; // 1차 — 실물 미로드

  it('condition 없음 → 무조건 match', () => {
    expect(matchCondition(undefined, firstPass)).toBe('match');
  });

  it('${actor.team_id} 치환 — 소유팀 일치 → match, 불일치 → mismatch', () => {
    const condition = { owner_team_id: '${actor.team_id}' };
    expect(matchCondition(condition, withResource)).toBe('match');
    expect(matchCondition(condition, { actor, resource: { ownerTeamId: 99 } })).toBe('mismatch');
  });

  it('${actor.role_id} 치환 — 역할 공유 판정', () => {
    const condition = { owner_role_id: '${actor.role_id}' };
    expect(matchCondition(condition, withResource)).toBe('match');
    expect(matchCondition(condition, { actor, resource: { ownerRoleId: 3 } })).toBe('mismatch');
  });

  it('1차(실물 미로드) — owner_* 키는 indeterminate', () => {
    expect(matchCondition({ owner_team_id: '${actor.team_id}' }, firstPass)).toBe('indeterminate');
    expect(matchCondition({ owner_role_id: '${actor.role_id}' }, firstPass)).toBe('indeterminate');
  });

  it('배열 값 = OR — 하나라도 맞으면 match', () => {
    expect(matchCondition({ owner_team_id: ['7', '10'] }, withResource)).toBe('match');
    expect(matchCondition({ owner_team_id: ['7', '8'] }, withResource)).toBe('mismatch');
  });

  it('리터럴 값 대조 (치환 변수 아님)', () => {
    expect(matchCondition({ owner_team_id: '10' }, withResource)).toBe('match');
  });

  it('target.team_id — 팀장 위임: 대상이 내 팀원이면 match, 아니면 mismatch, 대상 정보 없으면 미결', () => {
    const condition = { 'target.team_id': '${actor.team_id}' };
    expect(matchCondition(condition, { actor, target: { teamId: 10 } })).toBe('match');
    expect(matchCondition(condition, { actor, target: { teamId: 99 } })).toBe('mismatch');
    expect(matchCondition(condition, { actor })).toBe('indeterminate');
  });

  it('target.user_id — self 판정: 대상이 본인이면 match (${actor.user_id}는 항상 치환 가능)', () => {
    const condition = { 'target.user_id': '${actor.user_id}' };
    expect(matchCondition(condition, { actor, target: { userId: 1001 } })).toBe('match');
    expect(matchCondition(condition, { actor, target: { userId: 2002 } })).toBe('mismatch');
    expect(matchCondition(condition, { actor })).toBe('indeterminate');
  });

  it('null(로드했는데 값 없음)은 미결이 아니라 mismatch — 값 없는 대상 위임 전면 통과 구멍 차단', () => {
    const condition = { 'target.team_id': '${actor.team_id}' };
    // undefined = 미로드(미결·관대) / null = 값 없음 확정(불일치) — 2-pass 계약의 경계
    expect(matchCondition(condition, { actor, target: { teamId: undefined } })).toBe('indeterminate');
    expect(matchCondition(condition, { actor, target: { teamId: null } })).toBe('mismatch');
  });

  it('키 여럿 = AND — mismatch가 미결보다 우선한다', () => {
    const condition = { owner_team_id: '${actor.team_id}', owner_role_id: '${actor.role_id}' };
    // owner_team_id는 불일치 확정, owner_role_id는 미결 → 전체 mismatch (거짓 확정이 이김)
    expect(matchCondition(condition, { actor, resource: { ownerTeamId: 99 } })).toBe('mismatch');
    // 둘 다 재료 없음 → indeterminate
    expect(matchCondition(condition, firstPass)).toBe('indeterminate');
    // 둘 다 참 → match
    expect(matchCondition(condition, withResource)).toBe('match');
  });

  it('actor가 팀 미배정(null)이면 치환 실패 → 대조값이 있어도 mismatch', () => {
    const unassigned: PolicyActor = { userId: 1, teamId: null, roleId: null };
    expect(
      matchCondition({ owner_team_id: '${actor.team_id}' }, { actor: unassigned, resource: { ownerTeamId: 10 } }),
    ).toBe('mismatch');
  });
});
