import {
  anyOfType,
  coversResourceName,
  evaluate,
  formatResourceName,
  InvalidResourceNameError,
  overlapsResourceName,
  parseResourceName,
  ResourceScopeContext,
} from '@/lib/access-control';

/** A팀(10) 소속, BLUE 역할, 본인 1001. `{role_teams}`는 로드된 상태(10·20). */
const actor: ResourceScopeContext = {
  userId: '1001',
  teamId: '10',
  roleName: 'blue',
  roleTeamIds: ['10', '20'],
};

/** 1차 판정 — 실물도 팀 목록도 아직 없다. */
const firstPass: ResourceScopeContext = { userId: '1001', teamId: '10', roleName: 'blue' };

describe('parseResourceName', () => {
  it('긴 형태의 슬롯 다섯을 그대로 읽는다', () => {
    const parsed = parseResourceName('res:project:blue:10:1001:project/42');
    expect(parsed).toEqual({
      domain: 'project',
      role: { kind: 'literal', value: 'blue' },
      team: { kind: 'literal', value: '10' },
      user: { kind: 'literal', value: '1001' },
      path: ['project', '42'],
    });
  });

  it('빈칸은 "그 축이 없는 리소스"로, `*`는 "축 무관심"으로 읽는다', () => {
    const absent = parseResourceName('res:netmap::::node/9');
    expect(absent?.role).toEqual({ kind: 'absent' });
    expect(absent?.team).toEqual({ kind: 'absent' });

    const any = parseResourceName('res:netmap:*:*:*:node/9');
    expect(any?.team).toEqual({ kind: 'any' });
  });

  it('변수 슬롯을 인식한다', () => {
    const parsed = parseResourceName('res:project:{role_name}:{team_id}:{user_id}:project/42');
    expect(parsed?.role).toEqual({ kind: 'actor-role' });
    expect(parsed?.team).toEqual({ kind: 'actor-team' });
    expect(parsed?.user).toEqual({ kind: 'actor-user' });
  });

  it('짧은 형태는 소유 축이 없는 전역 리소스로 펼친다', () => {
    expect(parseResourceName('res:project/42')).toEqual(parseResourceName('res:project::::project/42'));
  });

  it.each([
    ['슬롯 자릿수 부족', 'res:project:42'],
    ['도메인 대문자', 'res:Project:::: project/42'.replace(' ', '')],
    ['path 슬롯 대문자', 'res:project::::project/A42'],
    ['team 자리에 0', 'res:project::0::project/42'],
    ['부분 글롭', 'res:project::::project/4*'],
    ['알 수 없는 변수', 'res:project::{squad_id}::project/42'],
  ])('형식 위반은 null이다 — %s', (_label, value) => {
    expect(parseResourceName(value)).toBeNull();
  });
});

describe('formatResourceName', () => {
  it('실물 주소를 조립한다', () => {
    const name = formatResourceName({ domain: 'project', teamId: 10, userId: 1001, path: ['project', 42] });
    expect(name).toBe('res:project::10:1001:project/42');
  });

  it('소유 축이 없으면 빈칸으로 남긴다', () => {
    expect(formatResourceName({ domain: 'netmap', path: ['node', 9] })).toBe('res:netmap::::node/9');
  });

  it('조립한 주소는 스스로 파싱된다(왕복)', () => {
    const name = formatResourceName({ domain: 'project', roleName: 'blue', teamId: 10, path: ['project', 7] });
    expect(parseResourceName(name)).not.toBeNull();
  });

  it.each([
    ['미결 토큰', { domain: 'project', path: ['project', '*'] }],
    ['대문자', { domain: 'project', path: ['project', 'A42'] }],
    ['구분자 혼입', { domain: 'project', path: ['project', '4/2'] }],
    ['도메인 위반', { domain: 'Project', path: ['project', '42'] }],
    ['역할 대문자', { domain: 'project', roleName: 'BLUE', path: ['project', '42'] }],
  ])('실물 주소에 올 수 없는 값은 던진다 — %s', (_label, parts) => {
    expect(() => formatResourceName(parts as Parameters<typeof formatResourceName>[0])).toThrow(
      InvalidResourceNameError,
    );
  });
});

describe('coversResourceName — deny가 쓰는 보수 판정', () => {
  const request = 'res:project::10:1001:project/42';

  it('축 전체(`*`) 패턴은 덮는다', () => {
    expect(coversResourceName(['res:project:*:*:*:project/*'], request, actor)).toBe('match');
  });

  it('전체 와일드카드는 무엇이든 덮는다', () => {
    expect(coversResourceName(['res:*'], request, actor)).toBe('match');
  });

  it('변수는 actor로 해소해 대조한다', () => {
    expect(coversResourceName(['res:project::{team_id}:{user_id}:project/42'], request, actor)).toBe('match');
    const other: ResourceScopeContext = { ...actor, teamId: '99' };
    expect(coversResourceName(['res:project::{team_id}:{user_id}:project/42'], request, other)).toBe('mismatch');
  });

  it('요청이 종류 단위(1차)면 콕집기 패턴은 덮지 못한다 — deny 보류의 근거', () => {
    expect(coversResourceName(['res:project::10:1001:project/42'], anyOfType('project', 'project'), actor)).toBe(
      'mismatch',
    );
  });

  it('자릿수가 다르면 무매치다 — 상위 경로가 하위를 덮지 않는다', () => {
    expect(coversResourceName(['res:project::10:1001:project'], request, actor)).toBe('mismatch');
  });

  it('축이 없는 리소스는 빈칸 패턴만 덮는다', () => {
    const global = 'res:netmap::::node/9';
    expect(coversResourceName(['res:netmap::::node/*'], global, actor)).toBe('match');
    expect(coversResourceName(['res:netmap::10::node/*'], global, actor)).toBe('mismatch');
  });

  it('`{role_teams}`가 미로드면 보류다 — 1차에서 deny가 앞서 발동하지 않는다', () => {
    expect(
      coversResourceName(['res:project::{role_teams}::project/42'], 'res:project::10::project/42', firstPass),
    ).toBe('indeterminate');
  });

  it('`{role_teams}`가 로드되면 확정 판정한다', () => {
    expect(coversResourceName(['res:project::{role_teams}::project/42'], 'res:project::10::project/42', actor)).toBe(
      'match',
    );
    expect(coversResourceName(['res:project::{role_teams}::project/42'], 'res:project::99::project/42', actor)).toBe(
      'mismatch',
    );
  });

  it('미배정 actor의 변수 패턴은 아무것도 덮지 않는다', () => {
    const unassigned: ResourceScopeContext = { userId: '1001', teamId: null, roleName: null };
    expect(coversResourceName(['res:project::{team_id}::project/42'], 'res:project::10::project/42', unassigned)).toBe(
      'mismatch',
    );
  });

  it('파싱 실패 패턴은 조용히 무시한다 — 안전 기본값', () => {
    expect(coversResourceName(['res:project:42', 'res:project:*:*:*:project/*'], request, actor)).toBe('match');
    expect(coversResourceName(['res:project:42'], request, actor)).toBe('mismatch');
  });
});

describe('overlapsResourceName — allow가 쓰는 관대 판정', () => {
  it('1차의 종류 단위 요청과 콕집기 패턴은 겹친다 — allow 후보', () => {
    expect(overlapsResourceName(['res:project::10:1001:project/42'], anyOfType('project', 'project'), actor)).toBe(
      'match',
    );
  });

  it('도메인이 다르면 겹치지 않는다', () => {
    expect(overlapsResourceName(['res:doc:*:*:*:guide/*'], 'res:project::10::project/42', actor)).toBe('mismatch');
  });

  it('타입이 다르면 겹치지 않는다 — prefix 오염 차단', () => {
    expect(overlapsResourceName(['res:project:*:*:*:projectx/*'], 'res:project::10::project/42', actor)).toBe(
      'mismatch',
    );
  });

  it('`{role_teams}` 미로드는 보류다 — 호출자가 관대 처리한다', () => {
    expect(
      overlapsResourceName(['res:project::{role_teams}::project/*'], 'res:project::10::project/42', firstPass),
    ).toBe('indeterminate');
  });
});

describe('anyOfType', () => {
  it('1차 판정용 종류 단위 주소를 만든다', () => {
    expect(anyOfType('project', 'project')).toBe('res:project:*:*:*:project/*');
  });

  it('문법 밖 입력은 던진다', () => {
    expect(() => anyOfType('Project', 'project')).toThrow(InvalidResourceNameError);
  });
});

describe('evaluate 경유 — 주소 문법이 실제 판정 경로에 물려 있는가', () => {
  const ceiling = [{ effect: 'allow' as const, actions: ['project:read'], resources: ['res:project:*:*:*:project/*'] }];
  const context = { actor: { userId: 1001, teamId: 10, roleId: 1, roleName: 'blue' } };

  it('내 팀 소유 리소스는 `{team_id}` 부여로 허용된다', () => {
    const result = evaluate({
      action: 'project:read',
      resource: 'res:project::10:1001:project/42',
      ceiling,
      grants: [{ effect: 'allow', actions: ['project:read'], resources: ['res:project::{team_id}:*:project/*'] }],
      context,
    });
    expect(result).toEqual({ allowed: true, reason: 'granted' });
  });

  it('남의 팀 소유 리소스는 같은 부여로 허용되지 않는다 — 소유 판정이 주소에서 끝난다', () => {
    const result = evaluate({
      action: 'project:read',
      resource: 'res:project::99:2002:project/42',
      ceiling,
      grants: [{ effect: 'allow', actions: ['project:read'], resources: ['res:project::{team_id}:*:project/*'] }],
      context,
    });
    expect(result).toEqual({ allowed: false, reason: 'no-grant' });
  });

  it('콕집기 deny는 1차(종류 단위)에서 보류되고 2차에서 확정된다', () => {
    const grants = [
      { effect: 'allow' as const, actions: ['project:read'], resources: ['res:project::{team_id}:*:project/*'] },
      { effect: 'deny' as const, actions: ['project:read'], resources: ['res:project::10:1001:project/42'] },
    ];
    // 1차 — 실물 미로드(종류 단위 주소): deny가 요청 전체를 덮지 못해 보류, allow가 통과한다
    expect(
      evaluate({ action: 'project:read', resource: anyOfType('project', 'project'), ceiling, grants, context }),
    ).toEqual({
      allowed: true,
      reason: 'granted',
    });
    // 2차 — 실물 주소: 콕집기 deny가 확정 발동한다
    expect(
      evaluate({ action: 'project:read', resource: 'res:project::10:1001:project/42', ceiling, grants, context }),
    ).toEqual({ allowed: false, reason: 'grant-denied' });
  });

  it('기존 짧은 형태 정책도 그대로 동작한다 — 하위호환', () => {
    const result = evaluate({
      action: 'project:read',
      resource: 'res:project/42',
      ceiling: [{ effect: 'allow', actions: ['project:read'], resources: ['res:project/*'] }],
      grants: [{ effect: 'allow', actions: ['project:read'], resources: ['res:project/*'] }],
      context,
    });
    expect(result).toEqual({ allowed: true, reason: 'granted' });
  });
});
