# 테스트 작성 가이드

backend-template의 테스트는 **단위(Unit)**, **통합(Integration)**, **E2E** 세 가지로 나뉜다.

```
┌─────────────────────────────────────────────────────────┐
│  E2E Test (supertest)                                    │
│  → HTTP 파이프라인: Auth, Validation, Guard, Response    │
│  → "API 계약이 지켜지는가?"                              │
├─────────────────────────────────────────────────────────┤
│  Integration Test (real DB)                              │
│  → Repository 쿼리, 트랜잭션, DB 제약조건                │
│  → "DB와 합쳐졌을 때 의도대로 동작하는가?"               │
├─────────────────────────────────────────────────────────┤
│  Unit Test (mock)                                        │
│  → Entity 도메인 로직, Service 분기, Guard 판단          │
│  → "이 클래스 단독으로 로직이 맞는가?"                   │
└─────────────────────────────────────────────────────────┘
```

---

## 0. 테스트 작성 전 — 케이스 enumeration (필수)

테스트 코드 작성 전에 검증 대상(메서드/엔드포인트)에 대해 아래 카테고리를 훑어 **해당되는 케이스를 먼저 나열한 뒤** 코드를 작성한다. happy path만 검증하고 끝내지 않는다. 이 절차는 `/test` 커맨드뿐 아니라 "테스트 만들자/짜줘" 같은 자연어 요청에도 동일 적용한다.

| #   | 카테고리         | 점검 질문                                                              |
| --- | ---------------- | ---------------------------------------------------------------------- |
| 1   | Happy path       | 정상 입력 → 기대 결과                                                  |
| 2   | 입력 경계값      | null / undefined / 빈 문자열·배열 / 0 / 음수 / 최대 길이               |
| 3   | 입력 형식 오류   | 잘못된 타입·형식 (DTO 검증은 E2E — service에서는 진입 후 분기에 집중)  |
| 4   | 권한             | 비로그인 / 다른 역할 / 본인 리소스 아님                                |
| 5   | 상태 전이·멱등성 | 이미 처리됨 / 같은 입력 재실행 / 잘못된 상태에서 호출                  |
| 6   | 자기참조·관계    | oldValue === newValue / 존재하지 않는 FK / 고아 레코드                 |
| 7   | 외부 의존성 실패 | repo가 null/empty 반환 / DB 제약 위반 / 트랜잭션 롤백                  |
| 8   | Side effect 검증 | 호출돼야 하는 mock 호출 여부 + **호출되면 안 되는 경로의 미호출 검증** |

---

## 테스트 타입 선택 기준

| 상황                                               | 권장 방식              |
| -------------------------------------------------- | ---------------------- |
| Entity 생성/수정, 상태 전이, 도메인 규칙 위반 예외 | 단위 테스트 (mock)     |
| Service 분기 로직, 조건부 호출 흐름, 이벤트 발행   | 단위 테스트 (mock)     |
| Guard/Policy 권한 판단 로직                        | 단위 테스트 (mock)     |
| MikroORM FilterQuery, soft delete, 날짜 조건 등    | 통합 테스트 (real DB)  |
| Repository 쿼리 정확성 (필터, JOIN, 페이지네이션)  | 통합 테스트 (real DB)  |
| 트랜잭션, cascade, unique 제약조건                 | 통합 테스트 (real DB)  |
| DTO Validation Pipe, Auth Guard, PolicyGuard 동작  | E2E 테스트 (supertest) |
| API 응답 포맷 (`R.data`, `R.page` 구조)            | E2E 테스트 (supertest) |

### 레이어별 중복 검증 방지

상위 레이어에서 하위 레이어가 이미 검증한 로직을 다시 테스트하지 않는다. 테스트 실패 시 원인 분리가 가능해야 한다:

- **E2E 실패** → 파이프라인 설정 문제 (Guard, Pipe, Interceptor, 응답 포맷)
- **Integration 실패** → 쿼리/비즈니스 로직 문제
- **Unit 실패** → 도메인 로직/분기 조건 문제

---

## 실행 환경

### Jest 설정 파일 (3-tier)

| 설정 파일                     | 대상        | testMatch                                           |
| ----------------------------- | ----------- | --------------------------------------------------- |
| `package.json` → `jest`       | 단위 테스트 | `<rootDir>/tests/**/unit/**/*.spec.ts`              |
| `tests/jest-integration.json` | 통합 테스트 | `<rootDir>/**/integration/**/*.integration.spec.ts` |
| `tests/jest-e2e.json`         | E2E 테스트  | `<rootDir>/**/*.e2e-spec.ts`                        |

모든 설정은 `_utils/setup-test-env.ts`를 `setupFiles`로 로드해 `.env.test`를 주입하고(**fallback — 셸/CI env가 이긴다**), `@/` → `src/`, `@test-utils/` → `tests/_utils/` 모듈 별칭을 매핑한다. 통합·e2e 설정은 `globalTeardown`(worker DB 정리)과 `maxWorkers: 4`(병렬)를 함께 선언한다.

### 실행 명령어

```bash
pnpm test                            # 단위 테스트 전체
pnpm test -- --watch                 # 단위 테스트 watch
pnpm test:integration                # 통합 테스트 (worker별 DB 병렬, TEST_DB_SUFFIX=it)
pnpm test:e2e                        # E2E 테스트 (worker별 DB 병렬, TEST_DB_SUFFIX=e2e, MIKRO_ORM_ENTITY_SOURCE=ts)
pnpm test:cov                        # 커버리지
pnpm typecheck                       # tsc --noEmit (swc는 타입 체크 안 함)
```

### 테스트 트랜스포머

Jest는 `@swc/jest`를 사용한다 (MikroORM v7이 ESM이므로 `ts-jest` 호환 불가). legacy 데코레이터 + decoratorMetadata가 켜져 있다.

> **주의**: `@swc/jest`는 타입 체킹을 하지 않는다. `pnpm typecheck`를 별도로 실행한다.

---

## 테스트 인프라 (`tests/_utils/`)

```
tests/
├── _utils/
│   ├── setup-test-env.ts          # .env.test 로드 + worker별 Postgres DB/Redis 논리 DB 배정
│   ├── global-teardown.ts         # worker DB 정리 (결정적 이름만, WITH FORCE)
│   ├── gwt.template.ts            # Given/When/Then 래퍼 (선택)
│   ├── helpers/
│   │   ├── db-test.helper.ts      # testDbName + truncateAll (metadata 기반 자동 truncate)
│   │   ├── logger-test.helper.ts  # silenceFrameworkLogger (실패 주입 스펙의 로그 침묵)
│   │   └── orm-test.helper.ts     # buildTestOrmConfig(pool 축소), initTestOrm
│   └── testing-modules/
│       └── test-auth.guard.ts     # E2E 경량 패턴 인증 시뮬레이션
├── <도메인>/
│   ├── unit/*.spec.ts
│   ├── integration/*.integration.spec.ts
│   └── e2e/*.e2e-spec.ts
```

> `@test-utils`는 `tests/_utils`를 가리키는 모듈 별칭이다(`tsconfig.json` + jest `moduleNameMapper`).
> `tests/_utils/` 안의 파일은 테스트가 아닌 유틸리티다. `.spec.ts` 확장자를 쓰지 않는다.

### 병렬 격리 좌표계 (worker별 Postgres DB × suite별 Redis 대역)

통합·e2e는 **jest worker별로 DB를 분리**해 병렬로 돈다(직렬 `--runInBand` 강제 해소). 격리 축은 둘이다:

- **Postgres**: `setup-test-env.ts`가 `POSTGRES_DB`를 `<base>_<suite>_<workerId>`로 재작성한다(`testDbName` — setup과 teardown이 같은 순수 함수를 공유). DB를 공유하면 truncate가 서로를 밟아 직렬이 강제되기 때문이다. suite 구분자(`TEST_DB_SUFFIX=it|e2e`)는 package.json 스크립트가 주입한다 — 통합·e2e는 별개 jest 프로세스라 worker id가 둘 다 1부터 시작하므로, suite 접두사 없이는 동시 실행 시 `_1`이 정면 충돌한다.
- **Redis**: suite별로 논리 DB 대역을 **고정 분할**한다(it=1..8, e2e=9..15; 0은 로컬 개발용). 키(epoch/rt/blocklist)가 userId 기반인데 worker마다 별도 Postgres를 쓰므로 같은 id가 여러 worker에 동시에 존재한다 — 논리 DB를 공유하면 한 worker의 무효화가 다른 worker의 세션을 끊는다. **대역 초과는 시끄럽게 실패**한다(setup-test-env가 throw) — 모듈러 배분은 wrap되며 다른 suite의 DB를 조용히 밟고, 증상이 "세션이 랜덤하게 끊긴다"로 나타나 원인을 찾기 어렵기 때문이다.

**teardown은 결정적이다**: `global-teardown.ts`가 `maxWorkers` 기반 이름(1..N)만 `DROP DATABASE ... WITH (FORCE)`로 지운다. `pg_database` 패턴 조회는 금지 — 같은 인스턴스의 다른 프로젝트 DB를 지울 수 있다. 반복 로컬 실행은 `KEEP_TEST_DB=1`로 DB를 남겨 `schema.update` 재사용으로 빨라진다.

**커넥션 총량 규칙**: `maxWorkers`(jest 설정, 현재 4) × 테스트 `pool.max`(orm-test.helper, 현재 5) ≤ Postgres `max_connections`(기본 100, 예약분 제외 97). **어느 한쪽을 바꾸면 이 계산을 다시 한다.**

### Metadata 기반 자동 truncate (`truncateAll`)

수동 테이블 목록(`TABLES_TO_TRUNCATE` 류) 대신 **ORM 메타데이터에서 테이블 목록을 동적으로 도출**하는 `truncateAll(em)`을 사용한다.

```typescript
// tests/_utils/helpers/db-test.helper.ts
export async function truncateAll(em: EntityManager): Promise<void> {
  const names = [...em.getMetadata().getAll().values()]
    .filter((m) => Boolean(m.tableName) && !m.abstract && !m.embeddable && !(m as { virtual?: boolean }).virtual)
    .map((m) => `"${m.schema ? m.schema + '"."' : ''}${m.tableName}"`);
  if (!names.length) return;
  await em
    .getConnection()
    .execute(`TRUNCATE TABLE ${names.join(', ')} RESTART IDENTITY CASCADE`, [], 'run', em.getTransactionContext());
}
```

- 엔티티를 추가해도 truncate 목록을 손댈 필요가 없다 (수동 배열의 "목록 누락/FK 순서 의존" 버그군 제거).
- `RESTART IDENTITY CASCADE`로 시퀀스 초기화 + 의존 행 정리를 한 번에 수행한다.
- ORM 설정이 `createForeignKeyConstraints: true`(DB FK 켜짐)여도, `CASCADE`가 FK 의존 행까지 정리하므로 teardown 순서를 신경 쓸 필요가 없다.
- abstract / embeddable / virtual 엔티티는 실제 테이블이 없으므로 제외된다.
- **호출자의 fork(EntityManager)를 받는다** — 스펙이 seed하는 fork의 트랜잭션 컨텍스트에서 실행해야 truncate와 seed가 같은 경계에 놓인다.

`beforeEach`에서 호출해 테스트 간 격리를 보장한다.

### 통합 테스트 ORM 설정

`tests/_utils/helpers/orm-test.helper.ts`의 `buildTestOrmConfig()`는 운영 `mikro-orm.config`를 **스프레드로 상속**하고 테스트가 바꿔야 하는 축(pool 축소)만 덮는다 — 설정을 통째로 재작성하면 운영과 드리프트가 생긴다(FK·allowGlobalContext가 테스트에서만 다른 세계가 됨). `initTestOrm()`으로 인스턴스를 초기화하며, ORM 설정을 중복 정의하지 않는다. dbName은 덮지 않는다 — worker별 이름은 setup-test-env가 env로 재작성한다.

```typescript
import { initTestOrm } from '@test-utils/helpers/orm-test.helper';
import { truncateAll } from '@test-utils/helpers/db-test.helper';
```

---

## 1. 단위 테스트 (Unit)

NestJS DI 없이 클래스를 직접 `new`로 생성하고, 의존성은 `jest.fn()` mock으로 주입한다.

### Mock Factory 패턴 (필수)

Mock은 **명시적 인터페이스 + builder 함수** 패턴을 사용한다.

```typescript
// ✅ 명시적 인터페이스 + builder
interface MockNoteRepo {
  findById: jest.Mock;
  findByIdWithComments: jest.Mock;
  save: jest.Mock;
}

function buildMockNoteRepo(overrides: Partial<MockNoteRepo> = {}): MockNoteRepo {
  return {
    findById: jest.fn(),
    findByIdWithComments: jest.fn(),
    save: jest.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

// 주입 시 as any 허용 (mock 인터페이스가 정의된 경우)
const mockRepo = buildMockNoteRepo();
service = new NoteService(mockRepo as any);
```

### 예외 검증 패턴

```typescript
// ✅ 에러 코드 구조 검증 (권장)
await expect(service.update(999, dto)).rejects.toMatchObject({
  response: { error: { code: '404_NOTE_001' } },
});

// ✅ Exception Factory 메시지 매칭 (코드가 없을 때)
await expect(service.update(999, dto)).rejects.toHaveProperty('message', NOTE_EXCEPTIONS.NOT_FOUND().message);

// ✅ 동기 예외
expect(() => note.changeStatus(Status.DONE)).toThrow(NOTE_EXCEPTIONS.INVALID_TRANSITION().message);
```

**우선순위**: `toMatchObject({ response.error.code })` > `toHaveProperty('message')` > `toThrow(message)`.
느슨한 `toBeInstanceOf(HttpException)`, `try/catch + fail()` 패턴은 쓰지 않는다.

---

## 2. 통합 테스트 (Integration)

실제 PostgreSQL(`backend_template_test`)에 연결해 Service + Repository를 검증한다.

```typescript
import ormConfig from '@/lib/database/mikro-orm.config';

describe('NoteService (Integration)', () => {
  let orm: MikroORM;
  let em: EntityManager;
  let service: NoteService;

  beforeAll(async () => {
    // jest(@swc/jest)에서는 glob 기반 엔티티 discovery가 동작하지 않아(메타데이터 0개) 클래스를
    // 명시적으로 주입한다. truncateAll/스키마 동기화가 메타데이터에 의존하므로 필수.
    orm = await MikroORM.init({ ...ormConfig, entities: [Note], entitiesTs: [Note] });
    await orm.schema.ensureDatabase();
    await orm.schema.update();         // 엔티티 기준 스키마 동기화 (v7: updateSchema → update)
  });

  afterAll(async () => {
    await orm.close(true);
  });

  beforeEach(async () => {
    em = orm.em.fork();               // 전역 EM 직접 사용 금지(allowGlobalContext off) → 테스트마다 fork
    // 격리: 같은 fork 커넥션에서 truncate. (throwaway fork로 truncate하면 미flush로 롤백되어 안 지워진다)
    await em.getConnection().execute('TRUNCATE TABLE "notes" RESTART IDENTITY CASCADE');
    service = new NoteService(new NoteRepository(em));
  });

  it('soft-deleted note는 기본 조회에서 제외된다', async () => { ... });
});
```

- worker별 DB 덕에 `--runInBand` 없이 병렬로 돈다(위 "병렬 격리 좌표계") — 스펙 간 DB 공유 가정 금지.
- **엔티티는 명시 주입**한다 — jest에서 glob discovery가 0개라 `initTestOrm()`(glob) 단독으로는 메타데이터가 비어 `truncateAll`/스키마 동기화가 동작하지 않는다.
- 스키마 동기화는 v7에서 `orm.schema.update()`(구 `updateSchema()` 아님), 사전 `ensureDatabase()`.
- truncate는 **seed와 같은 fork 컨텍스트**에서 실행한다(`truncateAll(em)`이 fork를 받는 이유). 전역 `orm.em` 커넥션은 지연 트랜잭션에 묶여 TRUNCATE가 롤백될 수 있다.
- actor(AuthSubject)의 `id`는 DB serial PK(`RESTART IDENTITY`로 1부터)와 **충돌하지 않게** 큰 값(예: 1000+)을 쓴다 — 충돌 시 `isSelf` 오판.
- 데이터 생성은 `em.persist(entity)` + `await em.flush()` (v7에서 `persistAndFlush` 제거됨).
- Service 분기 로직은 Unit으로, HTTP 파이프라인은 E2E로 보낸다.

---

## 3. E2E 테스트 (supertest)

`supertest`로 HTTP 요청을 보내 NestJS 파이프라인 전체를 검증한다. **Unit/Integration에서 검증할 수 없는 것**만 E2E에서 테스트한다: Validation Pipe, AuthGuard(401), PolicyGuard(403), 응답 포맷, 에러 응답 구조.

### 경량 패턴 (기본)

개별 Controller + mock Service를 등록하고, `TestAuthGuard`로 인증을 시뮬레이션한다. 기본 `TestAuthGuard`(`tests/_utils/testing-modules/test-auth.guard.ts`)는 인증(Tier0)만 통과시킨다 — **statement 모델에는 전역 bypass가 없으므로 Tier1(PolicyGuard)은 bypass되지 않는다**. 인가까지 통과해야 하는 테스트는 인메모리 정책 소스(`InMemoryPolicyDocumentSource` + `StatementAccessPolicyProvider`)를 `ACCESS_POLICY_PROVIDER`로 등록하고 필요한 문서를 부착한다(전권이 필요하면 `*` × `res:*` 문서). 레퍼런스: `tests/e2e/identity/users.e2e-spec.ts`.

```typescript
import { TestAuthGuard } from '@test-utils/testing-modules/test-auth.guard';

const moduleRef = await Test.createTestingModule({
  controllers: [NoteController, NoteAdminController],
  providers: [
    { provide: APP_GUARD, useClass: TestAuthGuard },
    { provide: APP_GUARD, useClass: PolicyGuard },
    { provide: NoteService, useValue: buildMockNoteService() },
    Reflector,
  ],
}).compile();

app = moduleRef.createNestApplication();
app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
await app.init();
```

```typescript
// 진짜 E2E — supertest로 전체 파이프라인 검증
await request(app.getHttpServer()).post('/admin/notes').send({ title: '제목', content: '내용' }).expect(201);
```

### 전체 앱 패턴 (예외적)

실제 인증 플로우나 DB 상태가 필요할 때만 `imports: [AppModule]` + real DB를 쓴다.

> **주의**: Controller를 직접 `new`로 생성하는 테스트는 E2E가 아니다. `.spec.ts`(단위)로 분류한다.

---

## 5. 공통 규칙

### Enum/Type 사용 (하드코딩 금지)

테스트에서도 소스의 enum/type을 import해서 쓴다. 문자열 하드코딩 금지.

```typescript
// ❌ 하드코딩
expect(note.status).toBe('DONE');
expect(session.revokeReason).toBe('reuse_detected');

// ✅ enum import
import { SessionRevokeReason } from '@/modules/auth/session-ledger.port';
expect(note.status).toBe(NoteStatus.DONE);
expect(session.revokeReason).toBe(SessionRevokeReason.REUSE_DETECTED);
```

### 테스트 설명 언어

- `describe`: 클래스/메서드명은 영문
- `it`: **국문 권장** — 비즈니스 요구사항을 한국어로 명확히 서술

### 구조 가이드라인

- `beforeEach`에서 mock/데이터를 초기화한다 (격리 보장).
- 한 `it` 블록에서 하나의 행위만 검증한다.
- 테스트 파일이 300줄을 넘으면 기능 단위로 분리를 고려한다.

---

## 6. MikroORM v7 테스트 유의사항

| 항목              | v6                                        | v7                                     |
| ----------------- | ----------------------------------------- | -------------------------------------- |
| 테스트 트랜스포머 | `ts-jest`                                 | `@swc/jest`                            |
| 스키마 동기화     | `orm.getSchemaGenerator().updateSchema()` | `orm.schema.updateSchema()`            |
| 데이터 시드       | `em.persistAndFlush(entity)`              | `em.persist(entity); await em.flush()` |
| 데코레이터 import | `from '@mikro-orm/core'`                  | `from '@mikro-orm/decorators/legacy'`  |
| `@Transactional`  | `NESTED` (savepoint)                      | `REQUIRED` (상위 트랜잭션 합류)        |
