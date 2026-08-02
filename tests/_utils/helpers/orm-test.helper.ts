import { MikroORM, Options } from '@mikro-orm/postgresql';

import ormConfig from '@/lib/database/mikro-orm.config';

/**
 * 테스트용 MikroORM 설정 — 운영 설정(mikro-orm.config)을 스프레드로 상속하고
 * 테스트가 바꿔야 하는 축만 덮는다. 설정을 통째로 재작성하면 운영과 드리프트가
 * 생긴다(FK 제약·allowGlobalContext 등이 테스트에서만 다른 세계가 됨).
 *
 * - dbName 은 여기서 덮지 않는다 — setup-test-env.ts 가 POSTGRES_DB 를 worker 별
 *   이름으로 재작성하므로, AppModule 을 부팅하는 e2e 까지 같은 지점에서 커버된다.
 * - pool 축소(max 5): 병렬 실행 시 워커 수 × pool.max ≤ Postgres max_connections
 *   이어야 한다(08-testing 커넥션 총량 규칙).
 */
export function buildTestOrmConfig(): Options {
  return {
    ...ormConfig,
    pool: { ...ormConfig.pool, min: 1, max: 5 },
  };
}

/** 테스트용 MikroORM 인스턴스를 초기화한다. 없는 DB 는 v7 이 connect 시 자동 생성한다. */
export function initTestOrm(): Promise<MikroORM> {
  return MikroORM.init(buildTestOrmConfig());
}
