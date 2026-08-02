/**
 * identity 모듈 public 배럴 — 외부(합성 루트 포함)는 이 배럴만 import한다(02-module-rules).
 * 서비스·엔티티는 모듈 내부 구현 — 타 도메인은 판정 엔진 provider(ACCESS_POLICY_PROVIDER 등
 * @Global export)와 포트 구현으로만 소비한다.
 */
export { IdentityModule } from './identity.module';
