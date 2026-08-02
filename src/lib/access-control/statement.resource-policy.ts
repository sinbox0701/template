import { ForbiddenException } from '@/common/exceptions';

import { AccessPolicyProvider } from './access-policy.provider';
import { PolicyActor, ResourceAttributes, TargetAttributes } from './policy-actor.type';
import { PolicyDocumentSource, TeamRoleSource } from './policy-document.source';
import { StatementAccessPolicyProvider } from './statement-access-policy.provider';

/**
 * StatementResourcePolicy (Tier2, statement 모델) — 실물 로드 후 service에서 호출하는
 * 2차 판정 진입점. 판정 규칙은 전부 evaluator에 있고, 도메인 정책이 남는 책임은 둘뿐이다:
 *
 * 1. 리소스 종류 명명(`resourceKind`) — `res:<kind>/<id>` 주소의 kind
 * 2. 실물 → 소유팀 추출(`ownerTeamIdOf`) — `owner_team_id` condition의 대조값
 *
 * `owner_role_id`는 리소스에 없으므로 여기서 team→role로 내부 해소해 채운다(TeamRoleSource).
 * 전역 bypass 분기는 없다 — 전권은 `actions:['*']` 정책이 붙은 주체로 표현된다.
 *
 * `loadAndAuthorize`(load-and-authorize.ts)와 함께 쓰는 것이 안전 경로다.
 *
 * ⚠️ 소유 개념이 없는 엔티티는 이 베이스의 대상이 아니다 — `ownerTeamIdOf`는 non-null 계약.
 * 2차에서 소유팀을 모르면 조건부 문서가 "미결"로 남아 관대 발동(1차 규칙)이 일어나기 때문에,
 * 소유 판정이 필요 없는 리소스는 condition 없는 정책으로만 다룬다.
 */
export abstract class StatementResourcePolicy<TEntity> {
  /** `res:<kind>/<id>` 주소의 kind. 액션 코드의 영역과 일치시키는 것을 관례로 한다. */
  abstract readonly resourceKind: string;

  /** 실물에서 소유팀을 추출한다. 소유 개념이 있는 엔티티만 이 베이스를 쓴다(non-null). */
  abstract ownerTeamIdOf(entity: TEntity): number | string;

  /** 실물의 PK. `res:<kind>/<id>` 주소를 만드는 재료. */
  abstract idOf(entity: TEntity): number | string;

  constructor(
    protected readonly provider: AccessPolicyProvider,
    protected readonly teamRoles: TeamRoleSource,
  ) {}

  /**
   * 2차 인가 — 거부 시 ForbiddenException. `loadAndAuthorize`와 함께 쓰는 것이 안전 경로다.
   * 행위 대상이 사람인 액션(부착 등)은 `target`으로 대상 속성을 넘긴다.
   */
  async authorize(actor: PolicyActor, action: string, entity: TEntity, target?: TargetAttributes): Promise<void> {
    const ownerTeamId = this.ownerTeamIdOf(entity);
    const resource: ResourceAttributes = {
      ownerTeamId,
      // 해소 실패(소유 팀 소멸·유효하지 않은 FK)는 **null(확정 불일치)** — undefined(미결)로
      // 흘리면 owner_role_id 조건이 관대 발동해 정상 소유 리소스까지 열린다(2-pass 계약).
      ownerRoleId: (await this.teamRoles.resolveRole(ownerTeamId)) ?? null,
    };
    const result = await this.provider.check(actor, action, `res:${this.resourceKind}/${this.idOf(entity)}`, {
      resource,
      target,
    });
    if (!result.allowed) {
      throw new ForbiddenException('해당 리소스에 대한 권한이 없습니다.');
    }
  }
}

/**
 * StatementAccessPolicyProvider + TeamRoleSource 묶음 생성 헬퍼 — 도메인 정책 구성 시
 * source 하나로 provider·teamRoles를 함께 만들 때 쓴다.
 */
export function buildStatementPolicyDeps(source: PolicyDocumentSource & TeamRoleSource): {
  provider: StatementAccessPolicyProvider;
  teamRoles: TeamRoleSource;
} {
  return { provider: new StatementAccessPolicyProvider(source), teamRoles: source };
}
