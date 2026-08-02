import { IsEnum, IsInt } from 'class-validator';

import { PrincipalType } from '../enum/principal-type.enum';

/**
 * 정책 부착 요청 — principal(team=천장/role=역할 기본/user=개인 부여)에 정책을 부착한다.
 * 같은 (정책, 대상) 활성 부착은 1개만 허용된다(재부여는 회수 후 새 부착). (응답은 `PolicyAttachmentData`)
 */
export class AttachPolicyRequest {
  /** 정책 ID */
  @IsInt()
  policyId!: number;

  /** 부착 대상 축 */
  @IsEnum(PrincipalType)
  principalType!: PrincipalType;

  /** 부착 대상 ID (principalType에 따라 teams/roles/users의 id) */
  @IsInt()
  principalId!: number;
}
