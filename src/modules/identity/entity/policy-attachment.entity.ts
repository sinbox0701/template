import { Ref, ref } from '@mikro-orm/core';
import { Entity, Enum, Index, ManyToOne, Property } from '@mikro-orm/decorators/legacy';

import { VersionedEntity } from '@/common/base/versioned.entity';

import { AttachmentStatus } from '../enum/attachment-status.enum';
import { PrincipalType } from '../enum/principal-type.enum';

import { Policy } from './policy.entity';

/**
 * 부여의 유일한 행위 — 권한 변경의 유일한 쓰기 지점. 재부여는 detached 행을 되돌리지 않고 **새 행**을
 * 만든다(detached 행 = 감사 이력). principal은 폴리모픽 논리 참조(실FK 없음) — 존재 검증은
 * 부착 서비스 책임이다(배타적 아크 대신 단일 컬럼 + 서비스 검증을 택했다).
 *
 * 도메인 내부 테이블 — 외부 FK·직접 조인 금지.
 */
@Entity()
// 활성 중복 부착 차단 — 재부여=새 행 모델에서 detach 대상 모호 방지.
@Index({
  name: 'policy_attachments_active_attach_uq',
  expression:
    'create unique index if not exists "policy_attachments_active_attach_uq" on "policy_attachments" ("policy_id", "principal_type", "principal_id") where "status" = \'attached\' and "deleted_at" is null',
})
// 권한 판정 핫패스 — 관문1이 매 요청 개인/역할/천장 부착을 principal 축으로 조회.
@Index({
  name: 'policy_attachments_principal_active_idx',
  expression:
    'create index if not exists "policy_attachments_principal_active_idx" on "policy_attachments" ("principal_type", "principal_id") where "status" = \'attached\' and "deleted_at" is null',
})
export class PolicyAttachment extends VersionedEntity {
  // FK 컬럼은 인덱스 필수(10-query-strategy). deprecated 일괄 회수 경로가 policy 축으로 조회한다.
  @ManyToOne(() => Policy, { ref: true, index: true, deleteRule: 'restrict' })
  policy!: Ref<Policy>;

  @Enum(() => PrincipalType)
  principalType!: PrincipalType;

  /** principalType에 따라 teams/roles/users를 가리키는 폴리모픽 id. */
  @Property({ type: 'integer' })
  principalId!: number;

  /** 부여자(users.id 논리 참조). */
  @Property({ type: 'integer' })
  grantedBy!: number;

  @Enum(() => AttachmentStatus)
  status: AttachmentStatus = AttachmentStatus.ATTACHED;

  /** 회수자(users.id 논리 참조). */
  @Property({ type: 'integer', nullable: true })
  detachedBy?: number;

  @Property({ type: 'timestamptz', nullable: true })
  detachedAt?: Date;

  static create(params: {
    policy: Policy;
    principalType: PrincipalType;
    principalId: number;
    grantedBy: number;
  }): PolicyAttachment {
    const attachment = new PolicyAttachment();
    attachment.policy = ref(params.policy);
    attachment.principalType = params.principalType;
    attachment.principalId = params.principalId;
    attachment.grantedBy = params.grantedBy;
    return attachment;
  }

  detach(by: number, at: Date): void {
    this.status = AttachmentStatus.DETACHED;
    this.detachedBy = by;
    this.detachedAt = at;
  }
}
