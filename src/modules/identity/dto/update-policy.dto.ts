import { IsObject, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

/**
 * 정책 수정 요청 — builtin은 409로 거부된다. 문서를 주면 전체 교체(zod 재검증).
 * 폐기는 별도 액션(`POST /policies/:id/deprecate`). (응답은 `PolicyData`)
 */
export class UpdatePolicyRequest {
  /** 정책 이름 */
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  name?: string;

  /** statement 문서 (전체 교체) */
  @IsOptional()
  @IsObject()
  document?: Record<string, unknown>;
}
