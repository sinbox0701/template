import { PolicyStatement } from './policy.schema';
import { PolicyActor } from './policy-actor.type';

/**
 * 문서 공급 추상화 — provider가 판정에 쓸 statement 묶음을 어디서 가져올지 분리한다.
 *
 * 구현체의 책임(엔진은 모른다):
 * - **유효한 것만** 공급: policy가 active이고 attachment가 attached인 것 — 문서를 꺾거나
 *   부착을 떼면 자동 제외되는 것(즉시 회수)이 이 계약 위에서 성립한다.
 * - 캐시 전략: 천장(팀)·역할 부착은 메모리 캐시, 개인 부착은 매 요청 조회(위임 즉시 반영).
 *   무효화 배선을 포함해 DB 구현체의 몫이다.
 *
 * 엔진은 인메모리 구현(개발·테스트용)만 제공하고, DB 구현은 identity 도메인이 바인딩한다.
 */
export interface PolicyDocumentSource {
  /** 천장 묶음 — actor의 소속팀에 부착된 문서들의 statement. 팀 미배정이면 빈 배열. */
  getCeiling(actor: PolicyActor): Promise<readonly PolicyStatement[]>;
  /**
   * 역할 부여 — 역할(권한군)에 부착된 문서들. 개인 부여와 축을 분리한 이유: 천장·역할은
   * 세팅 후 잘 안 바뀌어 캐시 대상이고, 개인 부착은 매 요청 조회(위임 즉시 반영)라
   * 캐시하면 안 된다. 합쳐서 반환하면 이 캐시 경계를 그을 수 없다.
   */
  getRoleGrants(actor: PolicyActor): Promise<readonly PolicyStatement[]>;
  /** 개인 부여 — 사용자에게 직접 부착된 문서들. 항상 실시간 조회 대상. */
  getUserGrants(actor: PolicyActor): Promise<readonly PolicyStatement[]>;
}

/** 부여 묶음(역할 ∪ 개인) 합성 — provider·list-filter가 쓰는 공통 헬퍼. */
export async function collectGrants(
  source: PolicyDocumentSource,
  actor: PolicyActor,
): Promise<readonly PolicyStatement[]> {
  const [role, user] = await Promise.all([source.getRoleGrants(actor), source.getUserGrants(actor)]);
  return [...role, ...user];
}

/**
 * 팀 ↔ 역할(권한군) 해소. `owner_role_id` condition의 대조값은 리소스에 없으므로
 * (리소스는 `owner_team_id`만 가진다) 엔진이 team→role로 내부 해소해야 한다.
 * 역방향(role→teams)은 목록 필터가 역할 공유를 팀 집합으로 확장할 때 쓴다.
 * DB 구현은 소량 master라 단순 쿼리로 시작한다 — 병목이면 기동 시 전량 메모리 로드로 최적화.
 */
export interface TeamRoleSource {
  resolveRole(teamId: number | string): Promise<number | string | undefined>;
  teamsOfRole(roleId: number | string): Promise<ReadonlyArray<number | string>>;
}
