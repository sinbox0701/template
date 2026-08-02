import {
  InMemoryPolicyDocumentSource,
  ListTeamScope,
  ListTeamScopeResolver,
  PolicyActor,
  PolicyDocument,
} from '@/lib/access-control';

/** BLUE(1) 역할에 A팀(10)·B팀(20), RED(2) 역할에 C팀(30). 멤버는 BLUE A팀 소속. */
const TEAM_A = 10;
const TEAM_B = 20;
const TEAM_C = 30;
const BLUE = 1;
const RED = 2;

const member: PolicyActor = { userId: 1001, teamId: TEAM_A, roleId: BLUE };

const doc = (statements: PolicyDocument['statements']): PolicyDocument => ({ statements });

function buildResolver(attachments: {
  ceiling?: PolicyDocument[];
  roleGrants?: PolicyDocument[];
  userGrants?: PolicyDocument[];
}) {
  const source = new InMemoryPolicyDocumentSource({
    ceiling: { [TEAM_A]: attachments.ceiling ?? [] },
    roleGrants: { [BLUE]: attachments.roleGrants ?? [] },
    userGrants: { [member.userId]: attachments.userGrants ?? [] },
    teamRoles: { [TEAM_A]: BLUE, [TEAM_B]: BLUE, [TEAM_C]: RED },
  });
  return new ListTeamScopeResolver(source, source);
}

/** 팀 값 비교는 문자열 정규화로 (원본이 number든 string이든 동일 취급). */
function teamsOf(scope: ListTeamScope): string[] {
  if (scope.type !== 'teams') throw new Error(`teams 스코프가 아님: ${scope.type}`);
  return scope.teamIds.map(String).sort();
}

const WIDE_CEILING = doc([{ effect: 'allow', actions: ['project:*'], resources: ['res:project/*'] }]);

describe('ListTeamScopeResolver — 게이트 3케이스', () => {
  it('① 자기 팀만 — owner_team_id=${actor.team_id} 부여 → teams [A]', async () => {
    const resolver = buildResolver({
      ceiling: [WIDE_CEILING],
      roleGrants: [
        doc([
          {
            effect: 'allow',
            actions: ['project:read'],
            resources: ['res:project/*'],
            condition: { owner_team_id: '${actor.team_id}' },
          },
        ]),
      ],
    });
    const scope = await resolver.resolve(member, 'project:read', 'project');
    expect(teamsOf(scope)).toEqual([String(TEAM_A)]);
  });

  it('② 역할 공유 — owner_role_id=${actor.role_id} 부여 → BLUE의 팀 전부 [A, B] (RED의 C팀 제외)', async () => {
    const resolver = buildResolver({
      ceiling: [WIDE_CEILING],
      roleGrants: [
        doc([
          {
            effect: 'allow',
            actions: ['project:read'],
            resources: ['res:project/*'],
            condition: { owner_role_id: '${actor.role_id}' },
          },
        ]),
      ],
    });
    const scope = await resolver.resolve(member, 'project:read', 'project');
    expect(teamsOf(scope)).toEqual([String(TEAM_A), String(TEAM_B)]);
  });

  it('③ deny 제외 — 역할 공유 allow + B팀 deny → [A]', async () => {
    const resolver = buildResolver({
      ceiling: [WIDE_CEILING],
      roleGrants: [
        doc([
          {
            effect: 'allow',
            actions: ['project:read'],
            resources: ['res:project/*'],
            condition: { owner_role_id: '${actor.role_id}' },
          },
          {
            effect: 'deny',
            actions: ['project:read'],
            resources: ['res:project/*'],
            condition: { owner_team_id: String(TEAM_B) },
          },
        ]),
      ],
    });
    const scope = await resolver.resolve(member, 'project:read', 'project');
    expect(teamsOf(scope)).toEqual([String(TEAM_A)]);
  });
});

describe('ListTeamScopeResolver — 스코프 대수', () => {
  it('전권(condition 없는 allow) → all + 제외 없음', async () => {
    const resolver = buildResolver({
      ceiling: [WIDE_CEILING],
      roleGrants: [doc([{ effect: 'allow', actions: ['*'], resources: ['res:*'] }])],
    });
    expect(await resolver.resolve(member, 'project:read', 'project')).toEqual({ type: 'all', excludedTeamIds: [] });
  });

  it('all + 특정팀 deny → all에 excludedTeamIds (NOT IN 재료)', async () => {
    const resolver = buildResolver({
      ceiling: [WIDE_CEILING],
      roleGrants: [
        doc([
          { effect: 'allow', actions: ['project:read'], resources: ['res:project/*'] },
          {
            effect: 'deny',
            actions: ['project:read'],
            resources: ['res:project/*'],
            condition: { owner_team_id: String(TEAM_B) },
          },
        ]),
      ],
    });
    const scope = await resolver.resolve(member, 'project:read', 'project');
    expect(scope.type).toBe('all');
    expect((scope as Extract<ListTeamScope, { type: 'all' }>).excludedTeamIds.map(String)).toEqual([String(TEAM_B)]);
  });

  it('종류 전체 deny(condition 없음) → none', async () => {
    const resolver = buildResolver({
      ceiling: [WIDE_CEILING],
      roleGrants: [
        doc([
          { effect: 'allow', actions: ['project:read'], resources: ['res:project/*'] },
          { effect: 'deny', actions: ['project:read'], resources: ['res:project/*'] },
        ]),
      ],
    });
    expect(await resolver.resolve(member, 'project:read', 'project')).toEqual({ type: 'none' });
  });

  it('부여 없음 → none (default deny)', async () => {
    const resolver = buildResolver({ ceiling: [WIDE_CEILING] });
    expect(await resolver.resolve(member, 'project:read', 'project')).toEqual({ type: 'none' });
  });

  it('천장이 좁히면 부여가 넓어도 좁아진다 — 부여 all ∩ 천장 자기팀 → [A]', async () => {
    const resolver = buildResolver({
      ceiling: [
        doc([
          {
            effect: 'allow',
            actions: ['project:*'],
            resources: ['res:project/*'],
            condition: { owner_team_id: '${actor.team_id}' },
          },
        ]),
      ],
      roleGrants: [doc([{ effect: 'allow', actions: ['project:read'], resources: ['res:project/*'] }])],
    });
    const scope = await resolver.resolve(member, 'project:read', 'project');
    expect(teamsOf(scope)).toEqual([String(TEAM_A)]);
  });

  it('deny에도 ${actor.team_id} 치환 — 역할 공유에서 자기 팀만 빼기 → [B]', async () => {
    const resolver = buildResolver({
      ceiling: [WIDE_CEILING],
      roleGrants: [
        doc([
          {
            effect: 'allow',
            actions: ['project:read'],
            resources: ['res:project/*'],
            condition: { owner_role_id: '${actor.role_id}' },
          },
          {
            effect: 'deny',
            actions: ['project:read'],
            resources: ['res:project/*'],
            condition: { owner_team_id: '${actor.team_id}' },
          },
        ]),
      ],
    });
    const scope = await resolver.resolve(member, 'project:read', 'project');
    expect(teamsOf(scope)).toEqual([String(TEAM_B)]);
  });
});

describe('ListTeamScopeResolver — 제외 규칙', () => {
  it('target.team_id 조건 문서는 owner 축 목록에 기여하지 않는다', async () => {
    const resolver = buildResolver({
      ceiling: [WIDE_CEILING],
      roleGrants: [
        doc([
          {
            effect: 'allow',
            actions: ['project:read'],
            resources: ['res:project/*'],
            condition: { 'target.team_id': '${actor.team_id}' },
          },
        ]),
      ],
    });
    expect(await resolver.resolve(member, 'project:read', 'project')).toEqual({ type: 'none' });
  });

  it('target.user_id(본인 한정) 조건 문서는 어느 축에서도 기여하지 않는다 (보수 — 팀 축 환산 불가)', async () => {
    const resolver = buildResolver({
      ceiling: [doc([{ effect: 'allow', actions: ['user:*'], resources: ['res:user/*'] }])],
      roleGrants: [
        doc([
          {
            effect: 'allow',
            actions: ['user:read'],
            resources: ['res:user/*'],
            condition: { 'target.user_id': '${actor.user_id}' },
          },
        ]),
      ],
    });
    expect(await resolver.resolve(member, 'user:read', 'user', 'target')).toEqual({ type: 'none' });
  });

  it('번호 콕집기 allow는 목록에 기여하지 않는다 (보수 — 단건 접근은 2차에서 판정)', async () => {
    const resolver = buildResolver({
      ceiling: [WIDE_CEILING],
      roleGrants: [doc([{ effect: 'allow', actions: ['project:read'], resources: ['res:project/7'] }])],
    });
    expect(await resolver.resolve(member, 'project:read', 'project')).toEqual({ type: 'none' });
  });

  it('액션·종류가 다른 문장은 무시된다', async () => {
    const resolver = buildResolver({
      ceiling: [WIDE_CEILING],
      roleGrants: [
        doc([
          { effect: 'allow', actions: ['document:read'], resources: ['res:document/*'] },
          { effect: 'allow', actions: ['project:update'], resources: ['res:project/*'] },
        ]),
      ],
    });
    expect(await resolver.resolve(member, 'project:read', 'project')).toEqual({ type: 'none' });
  });
});

describe('ListTeamScopeResolver — 치환 축', () => {
  /**
   * 조건 키와 `${actor.*}` placeholder는 서로 독립이라 키와 다른 축의 placeholder도 저장된다.
   * 이때 목록이 **placeholder가 지정한 재료**를 쓰지 않으면 단건 판정(evaluate)과 값이 갈려
   * 스코프가 넓어진다 — 타팀 대상이 목록에만 뜨는 경로.
   */
  it('target.team_id 에 ${actor.role_id} 를 쓰면 teamId 가 아니라 roleId 로 스코프를 만든다', async () => {
    const resolver = buildResolver({
      ceiling: [doc([{ effect: 'allow', actions: ['user:*'], resources: ['res:user/*'] }])],
      roleGrants: [
        doc([
          {
            effect: 'allow',
            actions: ['user:read'],
            resources: ['res:user/*'],
            condition: { 'target.team_id': '${actor.role_id}' },
          },
        ]),
      ],
    });
    const scope = await resolver.resolve(member, 'user:read', 'user', 'target');
    expect(teamsOf(scope)).toEqual([String(BLUE)]); // actor.roleId — teamId(TEAM_A)가 아니다
  });

  it('owner_role_id 에 ${actor.team_id} 를 쓰면 teamId 를 역할로 보고 확장한다(빈 집합)', async () => {
    const resolver = buildResolver({
      ceiling: [WIDE_CEILING],
      roleGrants: [
        doc([
          {
            effect: 'allow',
            actions: ['project:read'],
            resources: ['res:project/*'],
            condition: { owner_role_id: '${actor.team_id}' },
          },
        ]),
      ],
    });
    // TEAM_A(10)는 역할 id 가 아니므로 teamsOfRole 이 비어 스코프가 없다 — evaluate 도 동일하게 불일치.
    expect(await resolver.resolve(member, 'project:read', 'project')).toEqual({ type: 'none' });
  });
});
