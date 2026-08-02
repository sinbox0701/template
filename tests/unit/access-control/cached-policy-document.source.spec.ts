import {
  CachedPolicyDocumentSource,
  InMemoryPolicyCacheVersion,
  PolicyActor,
  PolicyDocumentSource,
  PolicyStatement,
} from '@/lib/access-control';

const member: PolicyActor = { userId: 1001, teamId: 10, roleId: 1 };

const ceilingStatement: PolicyStatement = { effect: 'allow', actions: ['project:*'], resources: ['res:project/*'] };
const roleStatement: PolicyStatement = { effect: 'allow', actions: ['project:read'], resources: ['res:project/*'] };
const userStatement: PolicyStatement = { effect: 'allow', actions: ['project:update'], resources: ['res:project/*'] };

/** 호출 횟수를 세는 delegate — 캐시 적중/재로드를 증명하는 계측기. */
function buildCountingDelegate() {
  const calls = { ceiling: 0, role: 0, user: 0 };
  const delegate: PolicyDocumentSource = {
    getCeiling: () => {
      calls.ceiling += 1;
      return Promise.resolve([ceilingStatement]);
    },
    getRoleGrants: () => {
      calls.role += 1;
      return Promise.resolve([roleStatement]);
    },
    getUserGrants: () => {
      calls.user += 1;
      return Promise.resolve([userStatement]);
    },
  };
  return { delegate, calls };
}

describe('CachedPolicyDocumentSource', () => {
  it('천장·역할은 캐시된다 — 반복 조회에 delegate 1회', async () => {
    const { delegate, calls } = buildCountingDelegate();
    const source = new CachedPolicyDocumentSource(delegate, new InMemoryPolicyCacheVersion());

    await source.getCeiling(member);
    await source.getCeiling(member);
    await source.getRoleGrants(member);
    await source.getRoleGrants(member);

    expect(calls.ceiling).toBe(1);
    expect(calls.role).toBe(1);
  });

  it('개인 부여는 캐시하지 않는다 — 매 조회 delegate 통과 (위임 즉시 반영)', async () => {
    const { delegate, calls } = buildCountingDelegate();
    const source = new CachedPolicyDocumentSource(delegate, new InMemoryPolicyCacheVersion());

    await source.getUserGrants(member);
    await source.getUserGrants(member);

    expect(calls.user).toBe(2);
  });

  it('invalidate() → 버전 불일치 → 다음 조회에서 재로드 (정책 수정 반영 경로)', async () => {
    const { delegate, calls } = buildCountingDelegate();
    const versions = new InMemoryPolicyCacheVersion();
    const source = new CachedPolicyDocumentSource(delegate, versions);

    await source.getCeiling(member);
    await source.getRoleGrants(member);
    await versions.invalidate(); // 정책/부착 변경 발행

    await source.getCeiling(member);
    await source.getRoleGrants(member);

    expect(calls.ceiling).toBe(2);
    expect(calls.role).toBe(2);
  });

  it('TTL 경과 시 버전이 같아도 재로드 (버전 소스 장애 대비 상한선)', async () => {
    const { delegate, calls } = buildCountingDelegate();
    let now = 1_000;
    const source = new CachedPolicyDocumentSource(delegate, new InMemoryPolicyCacheVersion(), {
      ttlMs: 500,
      now: () => now,
    });

    await source.getCeiling(member);
    now += 499;
    await source.getCeiling(member); // TTL 이내 — 캐시
    expect(calls.ceiling).toBe(1);

    now += 2;
    await source.getCeiling(member); // TTL 경과 — 재로드
    expect(calls.ceiling).toBe(2);
  });

  it('팀·역할 미배정 actor는 delegate를 부르지 않고 빈 배열', async () => {
    const { delegate, calls } = buildCountingDelegate();
    const source = new CachedPolicyDocumentSource(delegate, new InMemoryPolicyCacheVersion());
    const unassigned: PolicyActor = { userId: 9, teamId: null, roleId: null };

    expect(await source.getCeiling(unassigned)).toEqual([]);
    expect(await source.getRoleGrants(unassigned)).toEqual([]);
    expect(calls.ceiling).toBe(0);
    expect(calls.role).toBe(0);
  });

  it('캐시 키는 팀/역할 축 — 다른 팀·역할 actor는 별도 적재', async () => {
    const { delegate, calls } = buildCountingDelegate();
    const source = new CachedPolicyDocumentSource(delegate, new InMemoryPolicyCacheVersion());
    const otherTeam: PolicyActor = { userId: 2001, teamId: 30, roleId: 2 };

    await source.getCeiling(member);
    await source.getCeiling(otherTeam); // 다른 팀 — miss
    await source.getCeiling(otherTeam); // 같은 팀 — hit

    expect(calls.ceiling).toBe(2);
  });
});
