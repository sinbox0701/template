import { MikroORM } from '@mikro-orm/postgresql';

import { config } from 'dotenv';

import { testDbName } from './helpers/db-test.helper';

// jest globalTeardown — 메인 프로세스에서 1회 실행된다. setupFiles 는 워커 전용이라 여기서
// 돌지 않으므로 .env.test 를 직접 로드한다. override 없이 로드해 셸/CI env 가 우선한다.
config({ path: '.env.test' });

/**
 * worker 별 테스트 DB(`<base>_<suite>_<n>`)를 정리한다.
 *
 * - 삭제 대상은 `globalConfig.maxWorkers` 기반 **결정적 이름**(1..maxWorkers)만이다.
 *   `pg_database` 패턴 조회는 금지 — 같은 인스턴스의 다른 프로젝트/다른 실행의 DB 를 지운다.
 * - `WITH (FORCE)`(PG13+)로 잔여 커넥션을 강제 종료한다 — 실패한 스펙이 커넥션을 남겨도
 *   teardown 이 막히지 않는다.
 * - `KEEP_TEST_DB=1` 이면 남긴다 — 반복 로컬 실행 시 `schema.update` 가 기존 스키마를
 *   재사용해 빠르다. 단, 엔티티 삭제는 update 로 반영되지 않으므로 스키마가 낡았다 싶으면
 *   플래그 없이 한 번 돌려 지운다.
 *
 * 운영 ormConfig 는 import 하지 않는다 — 내부에서 `@/` alias 를 쓰는데 globalTeardown 에는
 * jest moduleNameMapper 가 적용되지 않는다. 관리 DB(postgres)에 최소 설정으로 연결한다.
 */
export default async function globalTeardown(globalConfig: { maxWorkers: number }): Promise<void> {
  if (process.env.KEEP_TEST_DB === '1') return;

  const base = process.env.POSTGRES_DB ?? 'backend_template_test';
  const suite = process.env.TEST_DB_SUFFIX;

  const orm = await MikroORM.init({
    dbName: 'postgres',
    host: process.env.POSTGRES_HOST,
    port: Number(process.env.POSTGRES_PORT),
    user: process.env.POSTGRES_USER,
    password: process.env.POSTGRES_PASSWORD,
    entities: [],
    discovery: { warnWhenNoEntities: false },
    ensureDatabase: false,
  });
  try {
    const connection = orm.em.getConnection();
    for (let workerId = 1; workerId <= globalConfig.maxWorkers; workerId += 1) {
      await connection.execute(`DROP DATABASE IF EXISTS "${testDbName(base, suite, workerId)}" WITH (FORCE)`);
    }
  } finally {
    await orm.close(true);
  }
}
