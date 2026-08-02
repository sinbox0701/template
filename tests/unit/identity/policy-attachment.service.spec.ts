import { silenceFrameworkLogger } from '@test-utils/helpers/logger-test.helper';

import { StatementAccessPolicyProvider } from '@/lib/access-control';
import { Policy } from '@/modules/identity/entity/policy.entity';
import { PolicyAttachment } from '@/modules/identity/entity/policy-attachment.entity';
import { PrincipalType } from '@/modules/identity/enum/principal-type.enum';
import type { PolicyRepository } from '@/modules/identity/repository/policy.repository';
import type { PolicyAttachmentRepository } from '@/modules/identity/repository/policy-attachment.repository';
import type { RoleRepository } from '@/modules/identity/repository/role.repository';
import type { TeamRepository } from '@/modules/identity/repository/team.repository';
import type { UserRepository } from '@/modules/identity/repository/user.repository';
import { PolicyAttachmentService, SYSTEM_ATTACHMENT_ACTOR } from '@/modules/identity/service/policy-attachment.service';

/**
 * 부착 서비스 분기 가드 단위 — 실 DB 없이 mock으로 검증한다(08: Service 분기 = unit).
 * 판정 파이프라인 관통(부착→반영, 회수→즉시 거부, 위임)은 integration 몫.
 */
interface Mocks {
  repo: { findById: jest.Mock; findActive: jest.Mock; save: jest.Mock; searchPage: jest.Mock };
  policyRepo: { findById: jest.Mock };
  teamRepo: { findById: jest.Mock };
  roleRepo: { findById: jest.Mock };
  userRepo: { findById: jest.Mock };
  provider: { check: jest.Mock };
  invalidator: { invalidate: jest.Mock };
}

function buildMocks(overrides: Partial<Mocks> = {}): Mocks {
  return {
    repo: {
      findById: jest.fn(),
      findActive: jest.fn().mockResolvedValue(null),
      save: jest.fn(),
      searchPage: jest.fn(),
    },
    policyRepo: { findById: jest.fn() },
    teamRepo: { findById: jest.fn() },
    roleRepo: { findById: jest.fn() },
    userRepo: { findById: jest.fn() },
    provider: { check: jest.fn().mockResolvedValue({ allowed: true, reason: 'granted' }) },
    invalidator: { invalidate: jest.fn().mockResolvedValue(undefined) },
    ...overrides,
  };
}

function buildService(mocks: Mocks): PolicyAttachmentService {
  return new PolicyAttachmentService(
    mocks.repo as unknown as PolicyAttachmentRepository,
    mocks.policyRepo as unknown as PolicyRepository,
    mocks.teamRepo as unknown as TeamRepository,
    mocks.roleRepo as unknown as RoleRepository,
    mocks.userRepo as unknown as UserRepository,
    mocks.provider as unknown as StatementAccessPolicyProvider,
    mocks.invalidator,
  );
}

const document = {
  statements: [{ effect: 'allow' as const, actions: ['project:read'], resources: ['res:project/*'] }],
};
const activePolicy = () => Policy.create({ name: 'P', document });
const deprecatedPolicy = () => {
  const policy = activePolicy();
  policy.deprecate();
  return policy;
};
const attachDto = { policyId: 1, principalType: PrincipalType.TEAM, principalId: 1 };

// 의도된 거부·실패 주입 스펙 — 서비스가 남기는 warn/error 는 정상 동작이다.
silenceFrameworkLogger();

describe('PolicyAttachmentService (분기 가드)', () => {
  it('attach — 정책 없음 404, 폐기 정책 409', async () => {
    const missing = buildMocks();
    missing.policyRepo.findById.mockResolvedValue(null);
    await expect(buildService(missing).attach(SYSTEM_ATTACHMENT_ACTOR, attachDto)).rejects.toMatchObject({
      response: { error: { code: '404_POLICY_NOT_FOUND' } },
    });

    const deprecated = buildMocks();
    deprecated.policyRepo.findById.mockResolvedValue(deprecatedPolicy());
    await expect(buildService(deprecated).attach(SYSTEM_ATTACHMENT_ACTOR, attachDto)).rejects.toMatchObject({
      response: { error: { code: '409_ATTACHMENT_POLICY_NOT_ACTIVE' } },
    });
  });

  it('attach — 폴리모픽 principal 존재 검증(축별 repo) 실패는 404', async () => {
    for (const [principalType, repoKey] of [
      [PrincipalType.TEAM, 'teamRepo'],
      [PrincipalType.ROLE, 'roleRepo'],
      [PrincipalType.USER, 'userRepo'],
    ] as const) {
      const mocks = buildMocks();
      mocks.policyRepo.findById.mockResolvedValue(activePolicy());
      mocks[repoKey].findById.mockResolvedValue(null);
      await expect(
        buildService(mocks).attach(SYSTEM_ATTACHMENT_ACTOR, { ...attachDto, principalType }),
      ).rejects.toMatchObject({ response: { error: { code: '404_ATTACHMENT_PRINCIPAL_NOT_FOUND' } } });
    }
  });

  it('attach — 활성 중복이면 409, invalidate는 호출되지 않는다', async () => {
    const mocks = buildMocks();
    mocks.policyRepo.findById.mockResolvedValue(activePolicy());
    mocks.teamRepo.findById.mockResolvedValue({ id: 1 });
    mocks.repo.findActive.mockResolvedValue(
      PolicyAttachment.create({
        policy: activePolicy(),
        principalType: PrincipalType.TEAM,
        principalId: 1,
        grantedBy: 0,
      }),
    );
    await expect(buildService(mocks).attach(SYSTEM_ATTACHMENT_ACTOR, attachDto)).rejects.toMatchObject({
      response: { error: { code: '409_ATTACHMENT_ALREADY_ATTACHED' } },
    });
    expect(mocks.invalidator.invalidate).not.toHaveBeenCalled();
  });

  it('detach — 없는 부착 404, 이미 detached 409', async () => {
    const missing = buildMocks();
    missing.repo.findById.mockResolvedValue(null);
    await expect(buildService(missing).detach(SYSTEM_ATTACHMENT_ACTOR, 1)).rejects.toMatchObject({
      response: { error: { code: '404_ATTACHMENT_NOT_FOUND' } },
    });

    const already = buildMocks();
    const detached = PolicyAttachment.create({
      policy: activePolicy(),
      principalType: PrincipalType.TEAM,
      principalId: 1,
      grantedBy: 0,
    });
    detached.detach(0, new Date());
    already.repo.findById.mockResolvedValue(detached);
    await expect(buildService(already).detach(SYSTEM_ATTACHMENT_ACTOR, 1)).rejects.toMatchObject({
      response: { error: { code: '409_ATTACHMENT_ALREADY_DETACHED' } },
    });
  });

  it('detach — 대상 유저 소멸 시 target 속성을 null(확정 불일치)로 판정에 넘긴다', async () => {
    const mocks = buildMocks();
    const attachment = PolicyAttachment.create({
      policy: activePolicy(),
      principalType: PrincipalType.USER,
      principalId: 1001,
      grantedBy: 0,
    });
    mocks.repo.findById.mockResolvedValue(attachment);
    mocks.userRepo.findById.mockResolvedValue(null); // 대상 소멸(soft-delete)

    await buildService(mocks).detach({ userId: 7, teamId: 10, roleId: 5 }, 1);
    expect(mocks.provider.check).toHaveBeenCalledWith(
      { userId: 7, teamId: 10, roleId: 5 },
      'user:detach_policy',
      'res:user/1001',
      { target: { teamId: null, userId: null } }, // 조건부 위임 문서는 mismatch — 전권(무조건) 문서만 통과
    );
  });

  it('principal 축별 액션으로 판정한다 — 천장(팀) 부착은 team:attach_policy', async () => {
    const mocks = buildMocks();
    mocks.policyRepo.findById.mockResolvedValue(activePolicy());
    mocks.teamRepo.findById.mockResolvedValue({ id: 1 });
    await buildService(mocks).attach({ userId: 7, teamId: 10, roleId: 5 }, attachDto);
    expect(mocks.provider.check).toHaveBeenCalledWith(expect.anything(), 'team:attach_policy', 'res:team/1', {});
  });

  it('개인(user) 부착은 user:attach_policy + 대상 실물 속성으로 판정한다 — 팀장 위임 경로', async () => {
    const mocks = buildMocks();
    mocks.policyRepo.findById.mockResolvedValue(activePolicy());
    mocks.userRepo.findById.mockResolvedValue({ id: 1001, team: { id: 10 } });
    await buildService(mocks).attach(
      { userId: 7, teamId: 10, roleId: 5 },
      { ...attachDto, principalType: PrincipalType.USER, principalId: 1001 },
    );
    expect(mocks.provider.check).toHaveBeenCalledWith(
      { userId: 7, teamId: 10, roleId: 5 },
      'user:attach_policy',
      'res:user/1001',
      { target: { teamId: 10, userId: 1001 } }, // target.team_id 조건 문서가 "내 팀원인가"를 대조한다
    );
  });

  it('시스템 경로(system)는 판정을 생략한다 — 시드·내부 배치 전용', async () => {
    const mocks = buildMocks();
    mocks.policyRepo.findById.mockResolvedValue(activePolicy());
    mocks.teamRepo.findById.mockResolvedValue({ id: 1 });
    await buildService(mocks).attach(SYSTEM_ATTACHMENT_ACTOR, attachDto);
    expect(mocks.provider.check).not.toHaveBeenCalled();
  });

  it('판정 거부(allowed=false)면 403 — HTTP 경로에 bypass는 없다', async () => {
    const mocks = buildMocks();
    mocks.provider.check.mockResolvedValue({ allowed: false, reason: 'no-grant' });
    mocks.policyRepo.findById.mockResolvedValue(activePolicy());
    mocks.teamRepo.findById.mockResolvedValue({ id: 1 });
    await expect(buildService(mocks).attach({ userId: 7, teamId: 10, roleId: 5 }, attachDto)).rejects.toMatchObject({
      response: { error: { code: '403_ATTACHMENT_DELEGATION_DENIED' } },
    });
  });
});
