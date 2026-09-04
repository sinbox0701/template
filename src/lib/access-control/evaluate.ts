import { ConditionContext, matchCondition, matchesAction } from './matchers';
import { PolicyStatement } from './policy.schema';
import { toResourceScope } from './policy-actor.type';
import { coversResourceName, overlapsResourceName } from './resource-name.matcher';

/**
 * statement 판정기 — 순수 함수. DB·Redis 호출 없음.
 *
 * 최종 권한 = 천장 ∩ (역할 부여 ∪ 개인 부여). 발동한 문장들로 2관문을 통과해야 허용:
 *   [부여 관문] 발동 deny 있음 → 거부 / 발동 allow 없음 → 거부 (아무도 안 줬으면 없는 것)
 *   [천장 관문] 발동 deny 있음 → 거부 / 발동 allow 없음 → 거부 (팀 활동범위 밖)
 *
 * 천장은 AWS IAM permission boundary에 해당하는 "팀 범위 상한" 축이다 — 부여가 아무리 넓어도
 * 소속팀 천장이 커버하지 않는 권한은 성립하지 않는다.
 *
 * **2-pass 계약** — 같은 함수를 1차(가드)·2차(service)에서 부른다. pass 파라미터는 없다:
 * 미결 처리 규칙 자체가 pass와 무관하게 sound하다.
 * - 1차는 실물 미로드(context.resource 없음, 요청 리소스는 종류 단위 `res:project/*`)
 *   → condition은 미결, 콕집기 패턴은 부분 겹침이 되고, 아래 관대/보류 규칙이 작동한다.
 * - 2차는 실물 속성이 채워져 미결이 사라지고 확정 판정이 된다.
 *
 * 관대/보류 규칙 (1차가 "2차라면 허용될 것"을 미리 거부하지 않기 위한 비대칭):
 * - allow: 리소스가 **겹치기만 하면**(overlaps) 후보, condition 미결이면 발동(관대)
 * - deny : 리소스가 요청을 **완전 포함**(covers)해야 하고 condition이 확정 match여야 발동.
 *          콕집기 deny(`res:project/7`)·조건부 deny는 1차에서 보류되고 2차에서 확정된다.
 */

export interface EvaluationInput {
  /** 요청 액션 — 정확 코드 (`project:update`). */
  action: string;
  /** 요청 리소스 — 1차는 종류 단위(`res:project/*`), 2차는 실물(`res:project/42`). */
  resource: string;
  /** 천장 묶음 — 소속팀에 부착된 문서들의 statement (없으면 천장 관문에서 전부 거부). */
  ceiling: readonly PolicyStatement[];
  /** 부여 묶음 — 역할 부착 ∪ 개인 부착. */
  grants: readonly PolicyStatement[];
  /** condition 치환·대조 재료. 1차는 actor만, 2차는 resource(·target) 속성 포함. */
  context: ConditionContext;
}

/** 거부 사유 — 감사·디버깅·테스트용. HTTP 응답 메시지로 구분 노출하지 않는다(정보 노출 방지). */
export type EvaluationReason = 'granted' | 'grant-denied' | 'no-grant' | 'ceiling-denied' | 'no-ceiling';

export interface EvaluationResult {
  allowed: boolean;
  reason: EvaluationReason;
}

/** allow 문장의 발동 여부 — 관대: 리소스 겹침 + condition 미결 허용. */
function allowFires(statement: PolicyStatement, input: EvaluationInput): boolean {
  if (statement.effect !== 'allow') return false;
  if (!matchesAction(statement.actions, input.action)) return false;
  // 리소스도 condition과 같은 3값이다 — 미결(변수 재료 미로드)이면 관대하게 발동시키고 2차에서 확정한다.
  const scope = toResourceScope(input.context.actor);
  if (overlapsResourceName(statement.resources, input.resource, scope) === 'mismatch') return false;
  return matchCondition(statement.condition, input.context) !== 'mismatch'; // match | indeterminate → 발동
}

/** deny 문장의 발동 여부 — 보수: 요청 완전 포함 + condition 확정 match만. 미결·부분 겹침은 보류. */
function denyFires(statement: PolicyStatement, input: EvaluationInput): boolean {
  if (statement.effect !== 'deny') return false;
  if (!matchesAction(statement.actions, input.action)) return false;
  // deny는 확정 포함만 — 미결은 보류하고 2차로 이월한다(콕집기 deny가 1차에서 죽지 않게).
  const scope = toResourceScope(input.context.actor);
  if (coversResourceName(statement.resources, input.resource, scope) !== 'match') return false;
  return matchCondition(statement.condition, input.context) === 'match';
}

/** 묶음 하나(부여 또는 천장)에 대한 관문 판정. */
function gate(statements: readonly PolicyStatement[], input: EvaluationInput): 'pass' | 'denied' | 'no-allow' {
  if (statements.some((statement) => denyFires(statement, input))) return 'denied'; // deny 최우선
  if (statements.some((statement) => allowFires(statement, input))) return 'pass';
  return 'no-allow';
}

/** 2관문 판정 — 부여 관문 → 천장 관문. 둘 다 통과해야 허용. */
export function evaluate(input: EvaluationInput): EvaluationResult {
  const grantGate = gate(input.grants, input);
  if (grantGate === 'denied') return { allowed: false, reason: 'grant-denied' };
  if (grantGate === 'no-allow') return { allowed: false, reason: 'no-grant' };

  const ceilingGate = gate(input.ceiling, input);
  if (ceilingGate === 'denied') return { allowed: false, reason: 'ceiling-denied' };
  if (ceilingGate === 'no-allow') return { allowed: false, reason: 'no-ceiling' };

  return { allowed: true, reason: 'granted' };
}
