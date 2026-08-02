/**
 * 부착 대상(principal) 3축 — 판정 공식 "천장(team) ∩ (역할(role) ∪ 개인(user))"의 축과 1:1.
 * principal_id는 이 타입에 따라 teams/roles/users를 가리키는 폴리모픽 논리 참조다(실FK 없음 —
 * 존재 검증은 부착 서비스 책임).
 */
export enum PrincipalType {
  TEAM = 'team',
  ROLE = 'role',
  USER = 'user',
}
