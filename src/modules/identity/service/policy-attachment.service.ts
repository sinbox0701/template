import { Inject, Injectable } from '@nestjs/common';

import { mapOptimisticLock, mapUniqueViolation } from '@/common/exceptions';
import { FrameworkLogger } from '@/core/logger/framework-logger';
import { ActionCode, PolicyActor, PolicyCacheInvalidator, StatementAccessPolicyProvider } from '@/lib/access-control';

import { AttachPolicyRequest } from '../dto/attach-policy.dto';
import { GetPolicyAttachmentListRequest, PolicyAttachmentData } from '../dto/get-policy-attachment.dto';
import { PolicyAttachment } from '../entity/policy-attachment.entity';
import { User } from '../entity/user.entity';
import { AttachmentStatus } from '../enum/attachment-status.enum';
import { PolicyStatus } from '../enum/policy-status.enum';
import { PrincipalType } from '../enum/principal-type.enum';
import { POLICY_EXCEPTIONS } from '../exception/policy.exception';
import { ATTACHMENT_EXCEPTIONS } from '../exception/policy-attachment.exception';
import { POLICY_CACHE_INVALIDATOR } from '../identity.tokens';
import { PolicyRepository } from '../repository/policy.repository';
import { PolicyAttachmentRepository } from '../repository/policy-attachment.repository';
import { RoleRepository } from '../repository/role.repository';
import { TeamRepository } from '../repository/team.repository';
import { UserRepository } from '../repository/user.repository';

/** 시스템 경로(시드·내부 배치)의 감사 sentinel — users.id 논리 참조라 실FK 없음. */
export const SYSTEM_ACTOR_ID = 0;

/**
 * 부착/회수의 행위 주체 — 판정 재료(AT 클레임) + 감사 id(grantedBy/detachedBy).
 * `system`은 시드·내부 배치 전용 스위치다 — **HTTP 경로는 항상 판정을 거친다**(bypass 없음).
 */
export interface AttachmentActor {
  userId: number;
  teamId: number | null;
  roleId: number | null;
  /** 시드·내부 배치 경로만 true. 사용자 요청 경로에서 절대 세우지 말 것. */
  system?: boolean;
}

/** 시스템 경로(시드·내부 배치)용 actor. */
export const SYSTEM_ATTACHMENT_ACTOR: AttachmentActor = {
  userId: SYSTEM_ACTOR_ID,
  teamId: null,
  roleId: null,
  system: true,
};

/**
 * 부여의 유일한 행위 지점 — 부착/회수 유스케이스.
 *
 * - **principal 존재 검증은 여기 책임**이다(폴리모픽 무FK).
 * - **모든 부착/회수는 evaluator 판정을 거친다** — principal 축별로 액션이 다르다:
 *   `user:attach/detach_policy`(개인 — `target.team_id` 조건으로 팀장 위임 표현) /
 *   `team:attach/detach_policy`(천장) / `role:attach/detach_policy`(역할 기본).
 *   부여 범위가 다른 액션을 한 코드로 뭉치면 위임이 곧 root가 된다 — 관리자는
 *   전권(super_admin) 정책으로 세 축을 모두 커버한다(별도 bypass 없음).
 * - 대상의 소속팀 없음(소멸 등)은 `null`로 확정 표기한다 — undefined(미결)로 흘리면
 *   관대 발동으로 위임이 전면 통과하는 구멍이 된다(엔진 2-pass 계약). 대상 유저가 소멸한
 *   부착의 회수는 조건부 위임 문서로는 불가(확정 불일치)하고 무조건(전권) 문서로만 가능하다.
 * - 회수는 행 삭제가 아니라 detached 꺾기(감사 이력 보존). 재부여는 새 행.
 * - 변경 시마다 캐시 버전을 올린다(전 인스턴스 즉시 재로드). save 성공 후
 *   invalidate 실패 시 최대 TTL(60s)까지 stale 창이 남는 것은 설계상 수용(상한선).
 */
@Injectable()
export class PolicyAttachmentService {
  private readonly logger = new FrameworkLogger(PolicyAttachmentService.name);

  constructor(
    private readonly repo: PolicyAttachmentRepository,
    private readonly policyRepo: PolicyRepository,
    private readonly teamRepo: TeamRepository,
    private readonly roleRepo: RoleRepository,
    private readonly userRepo: UserRepository,
    private readonly provider: StatementAccessPolicyProvider,
    @Inject(POLICY_CACHE_INVALIDATOR) private readonly cacheInvalidator: PolicyCacheInvalidator,
  ) {}

  async attach(actor: AttachmentActor, dto: AttachPolicyRequest): Promise<PolicyAttachmentData> {
    const policy = await this.policyRepo.findById(dto.policyId);
    if (!policy) throw POLICY_EXCEPTIONS.NOT_FOUND();
    if (policy.status !== PolicyStatus.ACTIVE) throw ATTACHMENT_EXCEPTIONS.POLICY_NOT_ACTIVE();

    const target = await this.loadPrincipal(dto.principalType, dto.principalId);
    await this.authorizeAttachment(actor, 'attach', dto.principalType, dto.principalId, target);

    if (await this.repo.findActive(dto.policyId, dto.principalType, dto.principalId)) {
      throw ATTACHMENT_EXCEPTIONS.ALREADY_ATTACHED();
    }
    const attachment = PolicyAttachment.create({
      policy,
      principalType: dto.principalType,
      principalId: dto.principalId,
      grantedBy: actor.userId,
    });
    // 활성 부착 partial unique가 최종 방어 — 동시 부착 레이스는 500이 아니라 409로.
    await mapUniqueViolation(() => this.repo.save(attachment), ATTACHMENT_EXCEPTIONS.ALREADY_ATTACHED);
    await this.cacheInvalidator.invalidate();
    this.logger.log(
      `attach id=${attachment.id} policyId=${dto.policyId} principal=${dto.principalType}/${dto.principalId} by=${actor.userId}`,
    );
    return this.toData(attachment);
  }

  async detach(actor: AttachmentActor, attachmentId: number): Promise<PolicyAttachmentData> {
    const attachment = await this.repo.findById(attachmentId);
    if (!attachment) throw ATTACHMENT_EXCEPTIONS.NOT_FOUND();
    if (attachment.status === AttachmentStatus.DETACHED) throw ATTACHMENT_EXCEPTIONS.ALREADY_DETACHED();

    const target =
      attachment.principalType === PrincipalType.USER ? await this.userRepo.findById(attachment.principalId) : null;
    await this.authorizeAttachment(actor, 'detach', attachment.principalType, attachment.principalId, target);

    attachment.detach(actor.userId, new Date());
    // 동시 회수는 version 충돌(OptimisticLock) — 500이 아니라 "이미 회수됨"(409)이 정확하다.
    await mapOptimisticLock(() => this.repo.save(attachment), ATTACHMENT_EXCEPTIONS.ALREADY_DETACHED);
    await this.cacheInvalidator.invalidate();
    this.logger.log(`detach id=${attachmentId} by=${actor.userId}`);
    return this.toData(attachment);
  }

  async getAttachmentList(
    query: GetPolicyAttachmentListRequest,
  ): Promise<{ list: PolicyAttachmentData[]; count: number }> {
    const { list, count } = await this.repo.searchPage(query);
    return { list: list.map((attachment) => this.toData(attachment)), count };
  }

  /** 폴리모픽 principal 존재 검증. USER면 판정용으로 실물을 돌려준다. */
  private async loadPrincipal(principalType: PrincipalType, principalId: number): Promise<User | null> {
    if (principalType === PrincipalType.TEAM) {
      if (!(await this.teamRepo.findById(principalId))) throw ATTACHMENT_EXCEPTIONS.PRINCIPAL_NOT_FOUND();
      return null;
    }
    if (principalType === PrincipalType.ROLE) {
      if (!(await this.roleRepo.findById(principalId))) throw ATTACHMENT_EXCEPTIONS.PRINCIPAL_NOT_FOUND();
      return null;
    }
    const user = await this.userRepo.findById(principalId);
    if (!user) throw ATTACHMENT_EXCEPTIONS.PRINCIPAL_NOT_FOUND();
    return user;
  }

  /** principal 축별 부착 액션 — 부여 범위가 다르므로 코드를 분리한다(액션 레지스트리 주석 참조). */
  private attachmentAction(verb: 'attach' | 'detach', principalType: PrincipalType): ActionCode {
    // `PrincipalType` 값이 곧 액션 영역이자 판정 kind다(`team`/`role`/`user`) — 삼항으로 다시
    // 매핑하면 축이 늘 때 조용히 기본값으로 새므로 값을 그대로 쓴다.
    // 반환 타입이 레지스트리(ActionCode) — 템플릿 리터럴 6조합이 전부 등록돼 있어야 컴파일된다.
    return `${principalType}:${verb}_policy`;
  }

  /**
   * 부착/회수 2차 판정 — 판정 규칙은 전부 evaluator에 있다. 개인(user) 축은 `target.team_id`
   * 조건이 "내 팀원인가"를 대조하고(팀장 위임), 천장(team)·역할(role) 축은 별도 액션이라
   * 그 코드를 부여받은 주체(관리자 전권 등)만 통과한다.
   */
  private async authorizeAttachment(
    actor: AttachmentActor,
    verb: 'attach' | 'detach',
    principalType: PrincipalType,
    principalId: number,
    target: User | null,
  ): Promise<void> {
    if (actor.system) return; // 시드·내부 배치 경로 — 사용자 요청이 아니다

    const policyActor: PolicyActor = {
      userId: actor.userId,
      teamId: actor.teamId,
      roleId: actor.roleId,
    };
    const action = this.attachmentAction(verb, principalType);
    const kind = principalType === PrincipalType.TEAM ? 'team' : principalType === PrincipalType.ROLE ? 'role' : 'user';
    const result = await this.provider.check(policyActor, action, `res:${kind}/${principalId}`, {
      // 대상 속성 없음(소멸 등)은 null(확정 불일치)로 — undefined는 미결이라 관대 발동으로 새는 구멍.
      ...(principalType === PrincipalType.USER
        ? { target: { teamId: target?.team.id ?? null, userId: target?.id ?? null } }
        : {}),
    });
    if (!result.allowed) {
      this.logger.warn(
        `attachment denied actor=${actor.userId} action=${action} target=${kind}/${principalId} reason=${result.reason}`,
      );
      throw ATTACHMENT_EXCEPTIONS.DELEGATION_DENIED();
    }
  }

  private toData(attachment: PolicyAttachment): PolicyAttachmentData {
    return {
      id: attachment.id,
      policyId: attachment.policy.id,
      principalType: attachment.principalType,
      principalId: attachment.principalId,
      grantedBy: attachment.grantedBy,
      status: attachment.status,
      detachedBy: attachment.detachedBy,
      detachedAt: attachment.detachedAt,
    };
  }
}
