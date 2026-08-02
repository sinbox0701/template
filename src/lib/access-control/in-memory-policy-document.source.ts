import { PolicyDocument, PolicyStatement } from './policy.schema';
import { PolicyActor } from './policy-actor.type';
import { PolicyDocumentSource, TeamRoleSource } from './policy-document.source';

/** 인메모리 부착 상태 — 개발·테스트용. 키는 전부 문자열 정규화해 비교한다. */
export interface InMemoryAttachments {
  /** 소속팀 id → 천장 문서들 */
  ceiling?: Record<string, PolicyDocument[]>;
  /** 역할(권한군) id → 부여 문서들 */
  roleGrants?: Record<string, PolicyDocument[]>;
  /** 사용자 id → 개인 부여 문서들 */
  userGrants?: Record<string, PolicyDocument[]>;
  /** 팀 id → 역할 id (TeamRoleSource 겸용) */
  teamRoles?: Record<string, number | string>;
}

/** 개발·테스트용 인메모리 구현. 운영 공급원은 identity 도메인의 DB source다. */
export class InMemoryPolicyDocumentSource implements PolicyDocumentSource, TeamRoleSource {
  constructor(private readonly attachments: InMemoryAttachments) {}

  getCeiling(actor: PolicyActor): Promise<readonly PolicyStatement[]> {
    if (actor.teamId === null) return Promise.resolve([]);
    return Promise.resolve(flatten(this.attachments.ceiling?.[String(actor.teamId)]));
  }

  getRoleGrants(actor: PolicyActor): Promise<readonly PolicyStatement[]> {
    if (actor.roleId === null) return Promise.resolve([]);
    return Promise.resolve(flatten(this.attachments.roleGrants?.[String(actor.roleId)]));
  }

  getUserGrants(actor: PolicyActor): Promise<readonly PolicyStatement[]> {
    return Promise.resolve(flatten(this.attachments.userGrants?.[String(actor.userId)]));
  }

  resolveRole(teamId: number | string): Promise<number | string | undefined> {
    return Promise.resolve(this.attachments.teamRoles?.[String(teamId)]);
  }

  teamsOfRole(roleId: number | string): Promise<ReadonlyArray<number | string>> {
    const entries = Object.entries(this.attachments.teamRoles ?? {});
    return Promise.resolve(entries.filter(([, role]) => String(role) === String(roleId)).map(([teamId]) => teamId));
  }
}

function flatten(documents: PolicyDocument[] | undefined): readonly PolicyStatement[] {
  return (documents ?? []).flatMap((document) => document.statements);
}
