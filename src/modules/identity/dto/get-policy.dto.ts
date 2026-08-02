import { IntersectionType } from '@nestjs/swagger';

import { KeywordQuery, OffsetPageQuery } from '@/common/base/dto';

import { PolicyStatus } from '../enum/policy-status.enum';

/** 정책 응답 형태. */
export class PolicyData {
  /** 정책 ID */
  id!: number;
  /**
   * 정책 이름
   * @example "Project Read"
   */
  name!: string;
  /** statement 문서 */
  document!: Record<string, unknown>;
  /** 설치 시 프리셋 여부 (true면 수정·폐기·삭제 불가) */
  isBuiltin!: boolean;
  /** 상태 (deprecated는 판정 수집에서 제외 — 일괄 회수) */
  status!: PolicyStatus;
}

/** 정책 목록 조회. */
export class GetPolicyListRequest extends IntersectionType(OffsetPageQuery, KeywordQuery) {}
