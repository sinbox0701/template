import { Injectable } from '@nestjs/common';

import { PolicyActor, PolicyDocumentSource, PolicyStatement } from '@/lib/access-control';

import { PrincipalType } from '../enum/principal-type.enum';
import { PolicyAttachmentRepository } from '../repository/policy-attachment.repository';

/**
 * PolicyDocumentSource DB 구현 — 판정 1단계(문서 수집)의 운영 공급원.
 * 수집 정본 쿼리는 `findEffectivePolicies`(attached + policy active만) — deprecated 전환·
 * detach가 자동 제외되는 것이 일괄/즉시 회수의 구현 원리다.
 *
 * 캐시는 여기 없다 — `CachedPolicyDocumentSource`가 이 소스를 감싸 천장·역할만 캐시한다
 * (개인 부여는 항상 이 소스로 직행 — 위임 즉시 반영).
 */
@Injectable()
export class DbPolicyDocumentSource implements PolicyDocumentSource {
  constructor(private readonly attachmentRepo: PolicyAttachmentRepository) {}

  /** 천장 묶음 — actor의 소속팀에 부착된 문서들. 미배정이면 빈 배열(천장 관문에서 전부 거부). */
  async getCeiling(actor: PolicyActor): Promise<readonly PolicyStatement[]> {
    if (actor.teamId === null) return [];
    return this.collect(PrincipalType.TEAM, Number(actor.teamId));
  }

  /** 역할 부여 — 역할(권한군)에 부착된 문서들. */
  async getRoleGrants(actor: PolicyActor): Promise<readonly PolicyStatement[]> {
    if (actor.roleId === null) return [];
    return this.collect(PrincipalType.ROLE, Number(actor.roleId));
  }

  /** 개인 부여 — 항상 실시간 조회 대상(캐시 금지 계약). */
  async getUserGrants(actor: PolicyActor): Promise<readonly PolicyStatement[]> {
    return this.collect(PrincipalType.USER, Number(actor.userId));
  }

  private async collect(principalType: PrincipalType, principalId: number): Promise<readonly PolicyStatement[]> {
    const policies = await this.attachmentRepo.findEffectivePolicies(principalType, principalId);
    return policies.flatMap((policy) => policy.document.statements);
  }
}
