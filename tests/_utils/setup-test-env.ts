import { config } from 'dotenv';

import { testDbName } from './helpers/db-test.helper';

// jest 는 NODE_ENV 가 비어 있으면 'test' 를 주입한다. 이건 셸/CI 가 의도한 설정이 아니고
// env 스키마('development'|'production')에도 없는 값이라, 지워서 .env.test 가 채우게 한다.
// (셸/CI 가 명시적으로 설정한 NODE_ENV 는 'test' 가 아니므로 이 분기에 안 걸린다.)
if (process.env.NODE_ENV === 'test') delete process.env.NODE_ENV;

// .env.test 는 fallback 이다 — 이미 설정된 env 를 덮지 않고 빈 키만 채운다(dotenv 기본 동작).
// 로컬은 셸에 아무것도 없으니 .env.test 의 localhost 값이 채워지고,
// CI 는 서비스 별칭(POSTGRES_HOST=postgres 등)을 variables 로 주입해 이긴다.
// override 로 덮으면 테스트를 로컬 밖에서 돌릴 수 없다.
config({ path: '.env.test' });

// jest worker 마다 별도 DB 를 쓴다 — DB 를 공유하면 truncate 가 서로를 밟아 직렬 실행이 강제된다.
// 여기(모든 jest 설정의 setupFiles)서 POSTGRES_DB 를 재작성하면 ormConfig 를 읽는 모든 경로가
// 자동으로 따라온다: initTestOrm() 경유 스펙뿐 아니라 AppModule 을 부팅하는 e2e 까지.
// suite 구분자(TEST_DB_SUFFIX=it|e2e)는 package.json 스크립트가 주입한다.
process.env.POSTGRES_DB = testDbName(
  process.env.POSTGRES_DB ?? 'backend_template_test',
  process.env.TEST_DB_SUFFIX,
  process.env.JEST_WORKER_ID ?? '1',
);

// Redis 도 worker 별로 논리 DB 를 나눈다 — 키(epoch:{userId}·rt:{userId}:*·blocked:{jti})가
// userId 기반인데 worker 마다 별도 Postgres 를 쓰므로 id 1 이 여러 worker 에서 동시에 존재한다.
// 같은 논리 DB 를 공유하면 한 worker 의 무효화가 다른 worker 의 세션을 끊는다.
// suite(it|e2e)까지 갈라야 통합·e2e 를 병렬로 돌려도 간섭이 없다(Postgres 는 TEST_DB_SUFFIX 로 이미 분리).
// suite 별로 논리 DB 대역을 고정 분할한다(1..15). 통합·e2e 는 별개 jest 프로세스라 동시에 돌 수 있으므로
// 대역이 겹치면 안 된다. 모듈러(`% 15`) 배분은 worker 수가 늘면 조용히 되돌아 감싸(wrap)
// 다른 suite 의 DB 를 밟는다 — Postgres 는 worker 별로 갈려 있어 멀쩡하고 Redis 만 겹치므로
// 증상이 "세션이 랜덤하게 끊긴다"로 나타나 원인을 찾기 어렵다. 조용히 겹치느니 여기서 시끄럽게 죽인다.
// (0 은 로컬 개발용으로 비워 둔다. env 스키마 REDIS_DB max=15.)
const REDIS_SUITE_RANGES = {
  it: { offset: 0, capacity: 8 }, // → REDIS_DB 1..8
  e2e: { offset: 8, capacity: 7 }, // → REDIS_DB 9..15
} as const;

const suite = process.env.TEST_DB_SUFFIX === 'e2e' ? 'e2e' : 'it';
const { offset, capacity } = REDIS_SUITE_RANGES[suite];
const redisWorker = Number(process.env.JEST_WORKER_ID ?? '1');

if (!Number.isFinite(redisWorker) || redisWorker < 1 || redisWorker > capacity) {
  const first = offset + 1;
  throw new Error(
    `[setup-test-env] Redis 논리 DB 대역 초과: suite=${suite} worker=${redisWorker} (대역 ${first}..${offset + capacity}, 최대 ${capacity} workers).\n` +
      `tests/jest-${suite === 'e2e' ? 'e2e' : 'integration'}.json 의 maxWorkers 를 ${capacity} 이하로 두거나 REDIS_SUITE_RANGES 배분을 조정하세요.`,
  );
}

process.env.REDIS_DB = String(offset + redisWorker);
