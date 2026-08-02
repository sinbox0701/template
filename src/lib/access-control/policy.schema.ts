import { z } from 'zod';

import {
  ACTION_CONDITION_KEYS,
  CONDITION_RESTRICTED_ACTIONS,
  isValidActionPattern,
  RESOURCE_KINDS,
} from './action.codes';

/**
 * policy.document 스키마 — statement 문서의 유일한 검증 지점.
 *
 * 문법은 동결이다: statement 4필드(effect/actions/resources/condition) + 아래 제약.
 * 저장이 시작된 뒤의 문법 변경은 저장된 문서 전체의 마이그레이션을 뜻한다.
 *
 * 읽는 법: "condition을 만족하는 경우에, resources에 대해, actions를, effect한다."
 */

/** 리소스 패턴 — `res:*` | `res:<종류>/<번호|*>`. 종류는 소문자 스네이크, 번호는 양의 정수. */
export const RESOURCE_PATTERN = /^res:(?:\*|[a-z][a-z0-9_]*\/(?:[1-9]\d*|\*))$/;

/**
 * condition 키 4종 — 엔진이 값을 채울 수 있는 것만. 키 추가 = 엔진 수정이므로 여기서 잠근다.
 * - `owner_team_id` : 대상 리소스의 소유 팀 (리소스가 가진 유일한 소유 컬럼)
 * - `owner_role_id` : 소유 팀이 속한 역할(권한군). 리소스엔 없음 — 엔진이 team→role로 내부 해소 (역할 공유 판정)
 * - `target.team_id`: 행위 대상인 **사람**의 소속팀 (팀장이 "내 팀원인가" 판정)
 * - `target.user_id`: 행위 대상인 사람 자신 (본인 한정 위임 — self 판정)
 */
export const CONDITION_KEYS = ['owner_team_id', 'owner_role_id', 'target.team_id', 'target.user_id'] as const;
export type ConditionKey = (typeof CONDITION_KEYS)[number];

/** condition 값에 허용되는 `${actor.*}` 치환 변수. 오타(`${actor.oops}`)는 저장 시 거부. */
const ACTOR_PLACEHOLDER = /^\$\{actor\.(user_id|team_id|role_id)\}$/;

const conditionValueItemSchema = z
  .string()
  .min(1)
  .refine((value) => !value.startsWith('${') || ACTOR_PLACEHOLDER.test(value), {
    message: '치환 변수는 ${actor.user_id} / ${actor.team_id} / ${actor.role_id}만 허용됩니다.',
  });

/** 단일 값 또는 배열(배열 = OR). */
const conditionValueSchema = z.union([conditionValueItemSchema, z.array(conditionValueItemSchema).min(1)]);

const conditionSchema = z
  .object({
    owner_team_id: conditionValueSchema.optional(),
    owner_role_id: conditionValueSchema.optional(),
    'target.team_id': conditionValueSchema.optional(),
    'target.user_id': conditionValueSchema.optional(),
  })
  .strict();

const statementSchema = z
  .object({
    effect: z.enum(['allow', 'deny']),
    actions: z
      .array(
        z.string().refine(isValidActionPattern, {
          message: '등록된 액션 코드 / 등록된 영역의 `영역:*` / `*` 만 허용됩니다.',
        }),
      )
      .min(1),
    resources: z
      .array(
        z
          .string()
          .regex(RESOURCE_PATTERN, 'res:<종류>/<번호|*> 또는 res:* 형식이어야 합니다.')
          // kind 오타(`res:usr/*`)는 형식이 맞아도 아무것도 매치하지 않아 조용히 죽는다 —
          // 액션 코드처럼 레지스트리로 잠근다(추가만 허용).
          .refine(
            (resource) => resource === 'res:*' || RESOURCE_KINDS.includes(resource.slice(4).split('/')[0] as never),
            { message: `등록된 리소스 종류만 허용됩니다: ${RESOURCE_KINDS.join(', ')}` },
          ),
      )
      .min(1),
    condition: conditionSchema.optional(),
  })
  .strict()
  .superRefine((statement, ctx) => {
    if (!statement.condition) return;
    const usedKeys = Object.keys(statement.condition);

    // 와일드카드는 제한 대상 액션을 포함할 수 있으므로 전부 펼쳐서 본다.
    const restrictedAreas = new Set(CONDITION_RESTRICTED_ACTIONS.map((code) => code.split(':')[0]));
    const effective = statement.actions.flatMap((action) => {
      if (action === '*') return CONDITION_RESTRICTED_ACTIONS;
      if (action.endsWith(':*') && restrictedAreas.has(action.slice(0, -2))) {
        return CONDITION_RESTRICTED_ACTIONS.filter((code) => code.startsWith(`${action.slice(0, -2)}:`));
      }
      const exact = CONDITION_RESTRICTED_ACTIONS.find((code) => code === action);
      return exact ? [exact] : [];
    });

    for (const action of new Set(effective)) {
      const allowed = ACTION_CONDITION_KEYS[action] ?? [];
      const unsupported = usedKeys.filter((key) => !allowed.includes(key));
      if (unsupported.length === 0) continue;
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['condition'],
        message:
          allowed.length === 0
            ? `${action}은 2차 판정이 없어 condition을 걸 수 없습니다(조건이 무시되고 무제한 권한이 됩니다). 조건 없는 문서로 부여하세요.`
            : `${action}에는 ${allowed.join(', ')} 조건만 쓸 수 있습니다 — ${unsupported.join(', ')}은 2차 판정이 채우지 않아 무시됩니다.`,
      });
      return;
    }
  });

export const policyDocumentSchema = z
  .object({
    statements: z.array(statementSchema).min(1),
  })
  .strict();

export type PolicyEffect = z.infer<typeof statementSchema>['effect'];
export type PolicyCondition = z.infer<typeof conditionSchema>;
export type PolicyStatement = z.infer<typeof statementSchema>;
export type PolicyDocument = z.infer<typeof policyDocumentSchema>;
