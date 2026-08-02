import { MikroORM } from '@mikro-orm/postgresql';

import { truncateAll } from '@test-utils/helpers/db-test.helper';
import { initTestOrm } from '@test-utils/helpers/orm-test.helper';

describe('integration smoke (db)', () => {
  let orm: MikroORM;

  beforeAll(async () => {
    orm = await initTestOrm();
    // worker 별 DB 는 빈 채로 생성된다 — 스펙은 자기 스키마를 스스로 동기화한다.
    // (공유 DB 시절에는 다른 스펙이 만든 테이블에 의존해도 통과했다 — 그 순서 의존을 여기서 끊는다.)
    await orm.schema.update();
  });

  afterAll(async () => {
    await orm.close(true);
  });

  it('connects to Postgres and runs a query', async () => {
    await truncateAll(orm.em.fork());

    const result = await orm.em.getConnection().execute<{ ok: number }[]>('SELECT 1 as ok');

    expect(result).toEqual([{ ok: 1 }]);
  });
});
