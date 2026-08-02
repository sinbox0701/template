import { EvaluationResult } from './evaluate';
import { PolicyActor, ResourceAttributes, TargetAttributes } from './policy-actor.type';

/**
 * 접근 판정 provider 계약 — Tier1 가드(1차, kind 단위)와 service(2차, 실물 속성)가 같은
 * `check`를 부른다(pass 구분 인자 없음 — evaluate 참조). statement 판정은 부여 문서를
 * 저장소에서 읽으므로 **비동기**다.
 *
 * 구현은 도메인이 `ACCESS_POLICY_PROVIDER` 토큰에 바인딩한다 — 기본 구현은
 * `StatementAccessPolicyProvider`(identity 도메인이 DB source + 캐시로 조립해 제공).
 */
export interface AccessPolicyProvider {
  check(
    actor: PolicyActor,
    action: string,
    resource: string,
    attributes?: { resource?: ResourceAttributes; target?: TargetAttributes },
  ): Promise<EvaluationResult>;
}

/** DI 토큰. 도메인은 이 토큰에 자신의 판정 구현을 바인딩한다. */
export const ACCESS_POLICY_PROVIDER = Symbol('ACCESS_POLICY_PROVIDER');
