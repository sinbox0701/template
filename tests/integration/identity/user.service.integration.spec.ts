import { EventEmitter2 } from '@nestjs/event-emitter';
import { EntityManager, MikroORM } from '@mikro-orm/postgresql';

import {
  InMemoryPolicyDocumentSource,
  ListTeamScopeResolver,
  PolicyActor,
  PolicyDocument,
  StatementAccessPolicyProvider,
} from '@/lib/access-control';
import ormConfig from '@/lib/database/mikro-orm.config';
import { SessionRevocationPort } from '@/modules/auth/session-revocation.port';
import { GetUserListRequest } from '@/modules/identity/dto/get-user.dto';
import { Role } from '@/modules/identity/entity/role.entity';
import { Team } from '@/modules/identity/entity/team.entity';
import { User } from '@/modules/identity/entity/user.entity';
import { TeamPosition } from '@/modules/identity/enum/team-position.enum';
import { TeamRepository } from '@/modules/identity/repository/team.repository';
import { UserRepository } from '@/modules/identity/repository/user.repository';
import { UserService } from '@/modules/identity/service/user.service';

/**
 * UserService 통합 — 실제 DB에서 2차 판정 + 쿼리(soft-delete, partial unique, 목록 스코프 WHERE)를
 * 검증한다. 정책 문서는 인메모리 소스로 공급한다(부착 저장은 policy 서브도메인 스펙 소관) —
 * 여기서 보는 것은 "statement 판정 ∘ 서비스 ∘ 레포 ∘ DB"의 합주다.
 */
describe('UserService (Integration)', () => {
  let orm: MikroORM;
  let em: EntityManager;
  let service: UserService;
  let sessionRevocation: { revokeAllSessions: jest.Mock; revokeSession: jest.Mock };

  // 시드 식별자(테스트마다 재시드)
  let teamA: Team;
  let teamB: Team;

  /** 전권 문서 — 구 SUPER의 statement 표현. */
  const fullDoc: PolicyDocument = { statements: [{ effect: 'allow', actions: ['*'], resources: ['res:*'] }] };
  /** 계정 관리 천장 — 팀 위임 부여가 커버되도록 user:* 어휘 포함. */
  const userAdminCeiling: PolicyDocument = {
    statements: [{ effect: 'allow', actions: ['user:read', 'user:manage'], resources: ['res:user/*'] }],
  };
  /** 팀 위임 문서 — 자기 팀원 한정 계정 관리(2차 target.team_id 확정 대조). */
  const delegateDoc: PolicyDocument = {
    statements: [
      {
        effect: 'allow',
        actions: ['user:read', 'user:manage'],
        resources: ['res:user/*'],
        condition: { 'target.team_id': '${actor.team_id}' },
      },
    ],
  };

  const ADMIN_TEAM = 500; // 합성 관리 팀 id — 실 teams 행 불필요(정책 소스만 참조)
  const adminActor: PolicyActor = { userId: 999, teamId: ADMIN_TEAM, roleId: null };
  const leaderOfA = (): PolicyActor => ({ userId: 1001, teamId: teamA.id, roleId: null });
  const leaderOfB = (): PolicyActor => ({ userId: 1002, teamId: teamB.id, roleId: null });

  beforeAll(async () => {
    // jest(@swc/jest) 환경에서는 glob 기반 엔티티 discovery가 동작하지 않아(메타데이터 0개) 클래스를
    // 명시적으로 주입한다. truncateAll/스키마 동기화가 메타데이터에 의존하므로 필수.
    orm = await MikroORM.init({ ...ormConfig, entities: [Role, Team, User], entitiesTs: [Role, Team, User] });
    await orm.schema.ensureDatabase();
    await orm.schema.update(); // 엔티티 기준 스키마 동기화 (v7: updateSchema→update)
  });

  afterAll(async () => {
    await orm.close(true);
  });

  beforeEach(async () => {
    // 테스트마다 fresh fork — 전역 EM 직접 사용 금지(allowGlobalContext off) + 테스트 간 격리.
    em = orm.em.fork();
    // 격리: 같은 fork 커넥션에서 truncate 후 seed flush가 한 트랜잭션으로 커밋되게 한다.
    await em.getConnection().execute('TRUNCATE TABLE "users", "teams", "roles" RESTART IDENTITY CASCADE');

    const role = Role.create('Red');
    teamA = Team.create('Team A', role);
    teamB = Team.create('Team B', role);
    em.persist([role, teamA, teamB]);
    await em.flush();

    // 정책 소스(인메모리): 천장은 팀별, 부여는 개인 부착으로 구성 — 부여 저장 경로는 policy 스펙 소관.
    const source = new InMemoryPolicyDocumentSource({
      ceiling: {
        [ADMIN_TEAM]: [fullDoc],
        [teamA.id]: [userAdminCeiling],
        [teamB.id]: [userAdminCeiling],
      },
      userGrants: {
        [adminActor.userId]: [fullDoc],
        1001: [delegateDoc],
        1002: [delegateDoc],
      },
      teamRoles: { [teamA.id]: role.id, [teamB.id]: role.id },
    });
    const provider = new StatementAccessPolicyProvider(source);
    const listScope = new ListTeamScopeResolver(source, source);
    sessionRevocation = { revokeAllSessions: jest.fn().mockResolvedValue(undefined), revokeSession: jest.fn() };
    // EventEmitter2는 발행만(핸들러 미등록) — createUser의 USER_CREATED emit이 no-op으로 흘러간다.
    service = new UserService(
      new UserRepository(em),
      new TeamRepository(em),
      provider,
      listScope,
      sessionRevocation as unknown as SessionRevocationPort,
      new EventEmitter2(),
    );
  });

  const createDto = (email: string, teamId: number) => ({
    email,
    password: 'password123',
    name: '사용자',
    teamId,
    position: TeamPosition.MEMBER,
  });

  it('팀 위임 actor는 자기 팀에 사용자를 생성한다', async () => {
    const created = await service.createUser(leaderOfA(), createDto('a@x.com', teamA.id));
    expect(created).toMatchObject({ email: 'a@x.com', teamId: teamA.id, position: TeamPosition.MEMBER });
  });

  it('목적지 판정 — 자기 팀 위임으로 타 팀에 생성은 거부된다', async () => {
    await expect(service.createUser(leaderOfA(), createDto('b@x.com', teamB.id))).rejects.toMatchObject({
      response: { error: { code: expect.stringContaining('USER_ACCESS_DENIED') } },
    });
  });

  it('부여 없는 actor는 생성이 거부된다 (default deny)', async () => {
    const nobody: PolicyActor = { userId: 7777, teamId: teamA.id, roleId: null };
    await expect(service.createUser(nobody, createDto('c@x.com', teamA.id))).rejects.toMatchObject({
      response: { error: { code: expect.stringContaining('USER_ACCESS_DENIED') } },
    });
  });

  it('중복 이메일은 거부된다', async () => {
    await service.createUser(leaderOfA(), createDto('dup@x.com', teamA.id));
    await expect(service.createUser(leaderOfA(), createDto('dup@x.com', teamA.id))).rejects.toMatchObject({
      response: { error: { code: expect.stringContaining('USER_EMAIL_DUPLICATED') } },
    });
  });

  it('cross-team 단건 조회는 404로 마스킹된다(IDOR + enumeration 차단)', async () => {
    const target = await service.createUser(leaderOfA(), createDto('a@x.com', teamA.id));
    // B팀 위임 actor — 2차 target.team_id 확정 대조에서 mismatch. 미존재와 동일 응답.
    await expect(service.getUser(leaderOfB(), target.id)).rejects.toMatchObject({
      response: { error: { code: expect.stringContaining('USER_NOT_FOUND') } },
    });
  });

  it('목록은 인가 스코프(WHERE)로 제한되고, 전권 actor는 전체를 본다', async () => {
    await service.createUser(leaderOfA(), createDto('a1@x.com', teamA.id));
    await service.createUser(adminActor, createDto('b1@x.com', teamB.id));

    const scopedToA = await service.getUserList(leaderOfA(), { offset: 0, limit: 20 } as GetUserListRequest);
    expect(scopedToA.list.every((u) => u.teamId === teamA.id)).toBe(true);
    expect(scopedToA.count).toBe(1);

    const all = await service.getUserList(adminActor, { offset: 0, limit: 20 } as GetUserListRequest);
    expect(all.count).toBe(2);

    // 부여 없는 actor — 스코프 none → 빈 결과(전체 노출 차단)
    const nobody: PolicyActor = { userId: 7777, teamId: null, roleId: null };
    expect(await service.getUserList(nobody, { offset: 0, limit: 20 } as GetUserListRequest)).toEqual({
      list: [],
      count: 0,
    });
  });

  it('soft-delete된 사용자는 이후 조회에서 제외되고, 같은 이메일 재생성이 허용된다(partial unique)', async () => {
    const u = await service.createUser(leaderOfA(), createDto('reuse@x.com', teamA.id));
    await service.deleteUser(leaderOfA(), u.id);
    em.clear();

    // 삭제 시 활성 세션 즉시 회수 배선 — 삭제된 계정의 옛 AT/RT가 계속 통과하는 창을 닫는다.
    expect(sessionRevocation.revokeAllSessions).toHaveBeenCalledWith(u.id);

    // 조회 제외(soft-delete 필터 → NOT_FOUND). 전권이라 인가는 통과하지만 행이 없어 NOT_FOUND.
    await expect(service.getUser(adminActor, u.id)).rejects.toMatchObject({
      response: { error: { code: expect.stringContaining('USER_NOT_FOUND') } },
    });
    // 동일 이메일 재생성 OK (partial unique: 죽은 행은 제약에서 제외)
    const again = await service.createUser(leaderOfA(), createDto('reuse@x.com', teamA.id));
    expect(again.email).toBe('reuse@x.com');
    expect(again.id).not.toBe(u.id);
  });
});
