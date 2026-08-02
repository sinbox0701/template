import { Injectable } from '@nestjs/common';
import { EntityManager } from '@mikro-orm/postgresql';

import { BaseRepository } from '@/common/base/base.repository';

import { GetPolicyAttachmentListRequest } from '../dto/get-policy-attachment.dto';
import { Policy } from '../entity/policy.entity';
import { PolicyAttachment } from '../entity/policy-attachment.entity';
import { AttachmentStatus } from '../enum/attachment-status.enum';
import { PolicyStatus } from '../enum/policy-status.enum';
import { PrincipalType } from '../enum/principal-type.enum';

@Injectable()
export class PolicyAttachmentRepository extends BaseRepository<PolicyAttachment> {
  constructor(em: EntityManager) {
    super(em, PolicyAttachment);
  }

  findById(id: number): Promise<PolicyAttachment | null> {
    return this.findOne({ id });
  }

  /** 활성 부착 단건 — 부분 유니크(policy, principal, status=attached)가 보장하는 그 행. */
  findActive(policyId: number, principalType: PrincipalType, principalId: number): Promise<PolicyAttachment | null> {
    return this.findOne({ policy: policyId, principalType, principalId, status: AttachmentStatus.ATTACHED });
  }

  /** 해당 정책의 부착 이력 수(상태 무관) — 정책 삭제 가드에 사용. */
  countByPolicy(policyId: number): Promise<number> {
    return this.count({ policy: policyId });
  }

  /** 부착 목록(이력 포함, 상태 무관) — 정책/principal 축 필터. 감사·세팅 화면용. */
  searchPage(query: GetPolicyAttachmentListRequest): Promise<{ list: PolicyAttachment[]; count: number }> {
    return this.findPage(
      {
        ...(query.policyId !== undefined ? { policy: query.policyId } : {}),
        ...(query.principalType !== undefined ? { principalType: query.principalType } : {}),
        ...(query.principalId !== undefined ? { principalId: query.principalId } : {}),
      },
      { offset: query.offset, limit: query.limit, orderBy: { createdAt: 'DESC' } },
    );
  }

  /**
   * **유효 문서 수집** — 판정 1단계의 정본 쿼리. principal에 부착된(attached) + 정책이
   * active인 문서만 모은다. deprecated 전환·detach가 여기서 자동 제외되는 것이
   * "일괄 회수/즉시 회수"의 구현 원리다. 핫패스 partial index(principal 축)를 탄다.
   */
  findEffectivePolicies(principalType: PrincipalType, principalId: number): Promise<Policy[]> {
    return this.find(
      { principalType, principalId, status: AttachmentStatus.ATTACHED, policy: { status: PolicyStatus.ACTIVE } },
      { populate: ['policy'] },
    ).then((attachments) => attachments.map((attachment) => attachment.policy.getEntity()));
  }
}
