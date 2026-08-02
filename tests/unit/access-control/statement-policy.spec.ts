import { ForbiddenException } from '@/common/exceptions';
import {
  buildStatementPolicyDeps,
  collectGrants,
  InMemoryPolicyDocumentSource,
  loadAndAuthorize,
  PolicyActor,
  PolicyDocument,
  StatementAccessPolicyProvider,
  StatementResourcePolicy,
} from '@/lib/access-control';

/** 검산 세팅 축약판 — BLUE(1) 역할, A팀(10)·B팀(20). 멤버는 A팀 소속. */
const TEAM_A = 10;
const TEAM_B = 20;
const BLUE = 1;

const member: PolicyActor = { userId: 1001, teamId: TEAM_A, roleId: BLUE };

const ceilingDoc: PolicyDocument = {
  statements: [{ effect: 'allow', actions: ['project:read', 'project:update'], resources: ['res:project/*'] }],
};
const memberDoc: PolicyDocument = {
  statements: [
    {
      effect: 'allow',
      actions: ['project:read'],
      resources: ['res:project/*'],
      condition: { owner_team_id: '${actor.team_id}' },
    },
  ],
};
const personalUpdateDoc: PolicyDocument = {
  statements: [
    {
      effect: 'allow',
      actions: ['project:update'],
      resources: ['res:project/*'],
      condition: { owner_team_id: '${actor.team_id}' },
    },
  ],
};
const roleShareDoc: PolicyDocument = {
  statements: [
    {
      effect: 'allow',
      actions: ['project:read'],
      resources: ['res:project/*'],
      condition: { owner_role_id: '${actor.role_id}' },
    },
  ],
};

function buildSource(overrides?: { userGrants?: Record<string, PolicyDocument[]> }) {
  return new InMemoryPolicyDocumentSource({
    ceiling: { [TEAM_A]: [ceilingDoc] },
    roleGrants: { [BLUE]: [memberDoc] },
    userGrants: overrides?.userGrants ?? {},
    teamRoles: { [TEAM_A]: BLUE, [TEAM_B]: BLUE },
  });
}

describe('InMemoryPolicyDocumentSource', () => {
  it('천장은 소속팀 기준, 부여는 역할 ∪ 개인 (collectGrants 합성)', async () => {
    const source = buildSource({ userGrants: { '1001': [personalUpdateDoc] } });
    expect(await source.getCeiling(member)).toHaveLength(1);
    expect(await source.getRoleGrants(member)).toHaveLength(1);
    expect(await source.getUserGrants(member)).toHaveLength(1);
    expect(await collectGrants(source, member)).toHaveLength(2); // 역할 1 + 개인 1
  });

  it('팀 미배정 actor는 천장이 빈 배열 — 천장 관문에서 전부 거부되는 재료', async () => {
    const source = buildSource();
    const unassigned: PolicyActor = { userId: 9, teamId: null, roleId: null };
    expect(await source.getCeiling(unassigned)).toEqual([]);
    expect(await collectGrants(source, unassigned)).toEqual([]);
  });

  it('team→role 해소', async () => {
    const source = buildSource();
    expect(await source.resolveRole(TEAM_A)).toBe(BLUE);
    expect(await source.resolveRole(999)).toBeUndefined();
  });
});

describe('StatementAccessPolicyProvider.check', () => {
  it('1차(종류 단위): 미결 condition 관대 발동으로 통과', async () => {
    const provider = new StatementAccessPolicyProvider(buildSource());
    const result = await provider.check(member, 'project:read', 'res:project/*');
    expect(result.allowed).toBe(true);
  });

  it('2차(실물 속성): 자기 팀 프로젝트 read 허용, 타팀 프로젝트 거부', async () => {
    const provider = new StatementAccessPolicyProvider(buildSource());
    const own = await provider.check(member, 'project:read', 'res:project/42', {
      resource: { ownerTeamId: TEAM_A },
    });
    expect(own.allowed).toBe(true);

    const other = await provider.check(member, 'project:read', 'res:project/77', {
      resource: { ownerTeamId: TEAM_B },
    });
    expect(other).toEqual({ allowed: false, reason: 'no-grant' });
  });

  it('개인 부착이 부여 묶음에 합류한다 — 부착 전 거부 → 부착 후 허용', async () => {
    const before = new StatementAccessPolicyProvider(buildSource());
    expect(
      (await before.check(member, 'project:update', 'res:project/42', { resource: { ownerTeamId: TEAM_A } })).allowed,
    ).toBe(false);

    const after = new StatementAccessPolicyProvider(buildSource({ userGrants: { '1001': [personalUpdateDoc] } }));
    expect(
      (await after.check(member, 'project:update', 'res:project/42', { resource: { ownerTeamId: TEAM_A } })).allowed,
    ).toBe(true);
  });
});

// ── StatementResourcePolicy (2차 진입점) ──────────────────────────────

interface Project {
  id: number;
  ownerTeamId: number;
}

class ProjectResourcePolicy extends StatementResourcePolicy<Project> {
  readonly resourceKind = 'project';
  ownerTeamIdOf(entity: Project): number {
    return entity.ownerTeamId;
  }
  idOf(entity: Project): number {
    return entity.id;
  }
}

function buildProjectPolicy(overrides?: { userGrants?: Record<string, PolicyDocument[]> }) {
  const { provider, teamRoles } = buildStatementPolicyDeps(buildSource(overrides));
  return new ProjectResourcePolicy(provider, teamRoles);
}

describe('StatementResourcePolicy', () => {
  const teamAProject: Project = { id: 42, ownerTeamId: TEAM_A };
  const teamBProject: Project = { id: 77, ownerTeamId: TEAM_B };

  it('자기 팀 프로젝트 read → 통과', async () => {
    await expect(buildProjectPolicy().authorize(member, 'project:read', teamAProject)).resolves.toBeUndefined();
  });

  it('타팀 프로젝트 read → ForbiddenException', async () => {
    await expect(buildProjectPolicy().authorize(member, 'project:read', teamBProject)).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('owner_role_id 내부 해소 — 역할 공유 정책이 있으면 타팀(같은 역할) 프로젝트도 통과', async () => {
    const policy = buildProjectPolicy({ userGrants: { '1001': [roleShareDoc] } });
    // teamRoles가 B팀→BLUE를 해소해 owner_role_id 조건이 match된다
    await expect(policy.authorize(member, 'project:read', teamBProject)).resolves.toBeUndefined();
  });

  it('team→role 해소 실패는 null(확정 불일치)로 굳는다 — 역할 공유 문서가 관대 발동하지 않는다', async () => {
    // 소유 팀이 소스에 없다(소멸·유효하지 않은 FK). undefined 로 흘리면 owner_role_id 조건이
    // 미결→관대 발동해 **정상 소유 리소스까지 열린다** — null 로 확정해 거부되어야 한다.
    const policy = buildProjectPolicy({ userGrants: { '1001': [roleShareDoc] } });
    const orphanProject: Project = { id: 99, ownerTeamId: 999 };

    await expect(policy.authorize(member, 'project:read', orphanProject)).rejects.toThrow(ForbiddenException);
  });
});

describe('loadAndAuthorize', () => {
  const teamBProject: Project = { id: 77, ownerTeamId: TEAM_B };
  const loader = (id: number) => Promise.resolve({ id, ownerTeamId: TEAM_B });

  it('async authorize 정책을 그대로 받는다 — 거부 시 Forbidden', async () => {
    await expect(
      loadAndAuthorize(loader, buildProjectPolicy(), member, 'project:read', teamBProject.id),
    ).rejects.toThrow(ForbiddenException);
  });

  it('maskNotFound — 인가 실패를 404 마스킹 예외로 치환 (enumeration 오라클 제거)', async () => {
    const notFound = new Error('PROJECT_NOT_FOUND');
    await expect(
      loadAndAuthorize(loader, buildProjectPolicy(), member, 'project:read', teamBProject.id, {
        maskNotFound: () => notFound,
      }),
    ).rejects.toBe(notFound);
  });

  it('허용되는 요청은 엔티티를 반환한다', async () => {
    const ownLoader = (id: number) => Promise.resolve({ id, ownerTeamId: TEAM_A });
    const entity = await loadAndAuthorize(ownLoader, buildProjectPolicy(), member, 'project:read', 42);
    expect(entity).toEqual({ id: 42, ownerTeamId: TEAM_A });
  });
});
