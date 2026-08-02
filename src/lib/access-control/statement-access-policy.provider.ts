import { AccessPolicyProvider } from './access-policy.provider';
import { evaluate, EvaluationResult } from './evaluate';
import { PolicyActor, ResourceAttributes, TargetAttributes } from './policy-actor.type';
import { collectGrants, PolicyDocumentSource } from './policy-document.source';

/**
 * StatementAccessPolicyProvider — 문서 수집(source) → evaluate 위임.
 *
 * **비동기다.** 구 매트릭스 provider(`can`)는 JWT claim만으로 판정해 동기였지만,
 * statement 판정은 부여 문서(특히 개인 부착)를 저장소에서 읽어야 한다.
 *
 * 같은 check를 1차(가드)·2차(service)가 부른다 — pass 구분 인자는 없다(evaluate 참조):
 * - 1차: `check(actor, 'project:read', 'res:project/*')` — 실물 없이 종류 단위
 * - 2차: `check(actor, 'project:read', 'res:project/42', { resource: { ownerTeamId, ownerRoleId } })`
 */
export class StatementAccessPolicyProvider implements AccessPolicyProvider {
  constructor(private readonly source: PolicyDocumentSource) {}

  async check(
    actor: PolicyActor,
    action: string,
    resource: string,
    attributes?: { resource?: ResourceAttributes; target?: TargetAttributes },
  ): Promise<EvaluationResult> {
    const [ceiling, grants] = await Promise.all([this.source.getCeiling(actor), collectGrants(this.source, actor)]);
    return evaluate({
      action,
      resource,
      ceiling,
      grants,
      context: { actor, resource: attributes?.resource, target: attributes?.target },
    });
  }
}
