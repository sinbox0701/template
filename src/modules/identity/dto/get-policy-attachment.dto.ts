import { IsEnum, IsInt, IsOptional } from 'class-validator';

import { OffsetPageQuery } from '@/common/base/dto';

import { AttachmentStatus } from '../enum/attachment-status.enum';
import { PrincipalType } from '../enum/principal-type.enum';

/** 정책 부착 응답 형태. */
export class PolicyAttachmentData {
  /** 부착 ID */
  id!: number;
  /** 정책 ID */
  policyId!: number;
  /** 부착 대상 축 */
  principalType!: PrincipalType;
  /** 부착 대상 ID */
  principalId!: number;
  /** 부여자 users.id (0 = 시스템 경로) */
  grantedBy!: number;
  /** 상태 (detached = 회수됨, 이력 보존) */
  status!: AttachmentStatus;
  /** 회수자 users.id (회수 전이면 없음) */
  detachedBy?: number;
  /** 회수 시각 (회수 전이면 없음) */
  detachedAt?: Date;
}

/** 부착 목록 조회 — 정책/principal 축 필터(감사·세팅 화면용, 이력 포함 상태 무관). */
export class GetPolicyAttachmentListRequest extends OffsetPageQuery {
  /** 정책 ID 필터 ("이 정책이 누구에게 붙어 있나") */
  @IsOptional()
  @IsInt()
  policyId?: number;

  /** 부착 대상 축 필터 */
  @IsOptional()
  @IsEnum(PrincipalType)
  principalType?: PrincipalType;

  /** 부착 대상 ID 필터 */
  @IsOptional()
  @IsInt()
  principalId?: number;
}
