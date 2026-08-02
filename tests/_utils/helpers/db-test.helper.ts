import { EntityManager } from '@mikro-orm/postgresql';

/**
 * jest worker 별 테스트 DB 이름. `<base>_<suite>_<workerId>` (suite 없으면 `<base>_<workerId>`).
 *
 * - suite(`TEST_DB_SUFFIX`): 통합/e2e 는 별개 jest 프로세스라 `JEST_WORKER_ID` 가 둘 다 1부터
 *   시작한다 — suite 접두사 없이는 동시 실행 시 `_1` 이 정면 충돌한다.
 * - 순수 함수로 둔 이유: worker 프로세스(setup)와 메인 프로세스(globalTeardown)가
 *   같은 이름 규칙을 공유해야 teardown 이 "만들어진 이름"을 정확히 지울 수 있다.
 */
export function testDbName(base: string, suite: string | undefined, workerId: string | number): string {
  return suite ? `${base}_${suite}_${workerId}` : `${base}_${workerId}`;
}

/**
 * 모든 (concrete) 엔티티 테이블을 TRUNCATE 한다.
 *
 * ORM 메타데이터에서 테이블 목록을 동적으로 도출하므로, 수동 테이블 목록을
 * 유지할 필요가 없다 — 수동 배열 방식이 야기하는 버그군(엔티티 추가 시 목록 누락,
 * FK 순서 의존 등)을 제거한다.
 *
 * abstract / embeddable / virtual 엔티티는 실제 테이블이 없으므로 제외하며,
 * RESTART IDENTITY CASCADE 로 시퀀스 초기화 + 의존 행 정리를 한 번에 수행한다.
 *
 * 호출자의 `EntityManager` 를 받는다 — 스펙은 `orm.em.fork()` 로 seed 하므로
 * 그 fork 의 트랜잭션 컨텍스트에서 실행해야 truncate 와 seed 가 같은 경계에 놓인다.
 */
export async function truncateAll(em: EntityManager): Promise<void> {
  const names = [...em.getMetadata().getAll().values()]
    .filter((m) => Boolean(m.tableName) && !m.abstract && !m.embeddable && !(m as { virtual?: boolean }).virtual)
    .map((m) => `"${m.schema ? m.schema + '"."' : ''}${m.tableName}"`);
  if (!names.length) return;
  await em
    .getConnection()
    .execute(`TRUNCATE TABLE ${names.join(', ')} RESTART IDENTITY CASCADE`, [], 'run', em.getTransactionContext());
}
