/**
 * identity 모듈 내부 DI 토큰 — 서브도메인 간 계약 주입용.
 *
 * 캐시 무효화는 lib 계약(`PolicyCacheInvalidator`)으로 주입한다 — 구현체(Redis 버전 카운터)는
 * 정책 서브도메인 소유지만, 발행 지점이 여러 서비스라 구현 경로 대신 토큰을 문다.
 */
export const POLICY_CACHE_INVALIDATOR = Symbol('POLICY_CACHE_INVALIDATOR');

/**
 * team→role 해소 소스(`TeamRoleSource`) — 도메인이 2차 판정(`StatementResourcePolicy`)을
 * 구성할 때 `ACCESS_POLICY_PROVIDER`와 함께 주입받는다. identity가 DB 구현을 바인딩·export 한다.
 */
export const TEAM_ROLE_SOURCE = Symbol('TEAM_ROLE_SOURCE');
