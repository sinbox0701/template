import { IsObject, IsString, MaxLength, MinLength } from 'class-validator';

/**
 * 정책 생성 요청 — 문서는 저장 시 statement 스키마(zod)로 검증된다(형식 오류·미등록 액션 코드는 400).
 * builtin 정책은 API로 만들 수 없다(설치 시드 전용). (응답은 `PolicyData`)
 */
export class CreatePolicyRequest {
  /**
   * 정책 이름 — 용도가 보이게 짓는다
   * @example "Project Read"
   */
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  name!: string;

  /**
   * statement 문서 `{ statements: [{ effect, actions[], resources[], condition? }] }`
   * @example { "statements": [{ "effect": "allow", "actions": ["project:read"], "resources": ["res:project/*"] }] }
   */
  @IsObject()
  document!: Record<string, unknown>;
}
