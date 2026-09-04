export type { AccessPolicyProvider } from './access-policy.provider';
export { ACCESS_POLICY_PROVIDER } from './access-policy.provider';
export type { ActionCode, ResourceKind } from './action.codes';
export {
  ACTION_AREAS,
  ACTION_CODES,
  ACTION_CONDITION_KEYS,
  CONDITION_RESTRICTED_ACTIONS,
  isRegisteredAction,
  isValidActionPattern,
  RESOURCE_KINDS,
} from './action.codes';
export type { AuthSubject } from './auth-subject.type';
export type { PolicyCacheInvalidator, PolicyCacheVersionSource } from './cached-policy-document.source';
export { CachedPolicyDocumentSource, InMemoryPolicyCacheVersion } from './cached-policy-document.source';
export { CurrentUser } from './current-user.decorator';
export type { EvaluationInput, EvaluationReason, EvaluationResult } from './evaluate';
export { evaluate } from './evaluate';
export type { InMemoryAttachments } from './in-memory-policy-document.source';
export { InMemoryPolicyDocumentSource } from './in-memory-policy-document.source';
export type { ListTeamScope } from './list-filter';
export { ListTeamScopeResolver } from './list-filter';
export type { AuthorizingPolicy } from './load-and-authorize';
export { loadAndAuthorize } from './load-and-authorize';
export type { ConditionContext, ConditionMatchResult } from './matchers';
export {
  coversResource,
  matchCondition,
  matchesAction,
  matchesActionPattern,
  overlapsResource,
  parseResource,
} from './matchers';
export { PolicyGuard } from './policy.guard';
export type { ConditionKey, PolicyCondition, PolicyDocument, PolicyEffect, PolicyStatement } from './policy.schema';
export { CONDITION_KEYS, policyDocumentSchema, RESOURCE_PATTERN } from './policy.schema';
export type { PolicyActor, ResourceAttributes, TargetAttributes } from './policy-actor.type';
export { toPolicyActor, toResourceScope } from './policy-actor.type';
export type { PolicyDocumentSource, TeamRoleSource } from './policy-document.source';
export { collectGrants } from './policy-document.source';
export type { RequiresMetadata } from './requires.decorator';
export { Requires, REQUIRES_KEY } from './requires.decorator';
export type {
  ParsedResourceName,
  ResourceName,
  ResourceNameParts,
  RoleScope,
  TeamScope,
  UserScope,
} from './resource-name';
export {
  anyOfType,
  formatResourceName,
  InvalidResourceNameError,
  parseResourceName,
  RESOURCE_FULL_WILDCARD,
} from './resource-name';
export type { ResourceScopeContext, ScopeMatch } from './resource-name.matcher';
export { coversResourceName, overlapsResourceName } from './resource-name.matcher';
export { buildStatementPolicyDeps, StatementResourcePolicy } from './statement.resource-policy';
export { StatementAccessPolicyProvider } from './statement-access-policy.provider';
