# NestJS Architecture

프로덕션에서 반복된 설계 결정을 "누가 작업해도 같은 품질"의 표준으로 증류한 **NestJS 백엔드 레퍼런스 아키텍처**.
스타터가 아니라 근거가 달린 설계 결정 모음이다 — 각 결정은 컨벤션 문서·기계 강제 규칙·살아있는 레퍼런스 구현으로 3중 배선되어 있다.

- **statement 정책 엔진 (정책=데이터)** — AWS IAM 컨셉(effect/actions/resources/condition, deny-override)의 정책 문서로 권한을 코드가 아닌 데이터로 관리. DB/Redis 무의존 순수 함수 `evaluate`(2관문: `천장 ∩ (역할 ∪ 개인)`)를 가드(1차, 실물 미로드)와 서비스(2차, 실물 확정 대조)가 공유하는 **2-pass 계약**. 전역 bypass 없음 — 전권도 정책 문서다.
- **아키텍처 경계를 CI가 강제** — 레이어 방향·모듈 격리·순환 금지 14룰(dependency-cruiser)이 위반 코드를 빌드에서 차단. 컨벤션 규범은 산문이 아니라 룰 레지스트리(`docs/convention/rules.yml`, 룰마다 강제 수단 선언)로 관리되고, 레지스트리↔설정 드리프트는 `pnpm rules:check`가 막는다.
- **프로덕션급 인증** — RT rotation + 재사용 탐지(family 전체 폐기), 세션 원장(감사 축 — 기록 실패 시 발급 보상), 기기별 강제 로그아웃, argon2id 타이밍 평탄화.
- **병렬 테스트 인프라** — jest worker별 Postgres DB + suite별 Redis 논리 DB 대역 분할로 통합·e2e까지 병렬 실행, 3계층 테스트가 CI 게이트.

```mermaid
flowchart LR
    REQ[Request] --> T0["Tier0 · AuthGuard<br/>jti · blocklist · epoch"]
    T0 --> T1["1차 · PolicyGuard<br/>@Requires — kind 단위"]
    T1 --> T2["2차 · Service<br/>실물 속성 확정 대조"]
    T1 -.-> E(("순수 함수<br/>evaluate"))
    T2 -.-> E
```

`auth` + `identity`(User/Team/Role/Policy) 모듈이 살아있는 레퍼런스 구현이고, 새 도메인은 이를 본떠 `src/modules/`에 얹는다.
**구현 현황**: 엔진 + 레퍼런스 도메인 1벌 — 의도적으로 최소를 유지한다. 아직 없는 것(outbox·metrics 등)은 [docs/tech-debt/](docs/tech-debt/README.md)에 도입 트리거와 함께 문서화되어 있다.

> 전체 정리본(상세 가이드): [Backend Template Guide (Notion)](https://dark-agenda-1b4.notion.site/Backend-Template-Guide-384222cff3e1801f9be5d39b7eb51ccb)
> 단일 진실 출처는 항상 repo다 — 문서와 코드가 어긋나면 `docs/convention/`·`CLAUDE.md`를 따른다.

## 목차

1. [기술 스택](#기술-스택)
2. [핵심 설계 결정](#핵심-설계-결정-왜-이렇게)
3. [빠른 시작](#빠른-시작)
4. [프로젝트 구조 & 폴더 원칙](#프로젝트-구조--폴더-원칙)
5. [모듈 내부 구조](#모듈-내부-구조)
6. [아키텍처 핵심](#아키텍처-핵심)
7. [레퍼런스 모듈: auth + identity](#레퍼런스-모듈-auth--identity)
8. [새 도메인 추가하기](#새-도메인-추가하기)
9. [개발 워크플로 (SDD)](#개발-워크플로-sdd)
10. [하네스 엔지니어링 (.claude/)](#하네스-엔지니어링-claude)
11. [운영 (CI/CD)](#운영-cicd)
12. [개발 스크립트](#개발-스크립트)
13. [문서](#문서)

---

## 기술 스택

| 항목            | 기술                  | 비고                                                                |
| --------------- | --------------------- | ------------------------------------------------------------------- |
| Runtime         | Node.js 24            | `package.json` engines                                              |
| Language        | TypeScript (strict)   |                                                                     |
| Framework       | NestJS 11             | SWC 빌드                                                            |
| ORM             | MikroORM v7           | Unit of Work, **legacy 데코레이터**(`@mikro-orm/decorators/legacy`) |
| DB / Cache      | PostgreSQL / Redis    | Redis는 graceful degradation(`safe` 메서드)                         |
| Auth            | JWT(HS256) + argon2id | AT 15m + RT 7d(rotation), httpOnly 쿠키, Redis blocklist            |
| Config          | zod typed config      | 부팅 시 env 검증                                                    |
| Package Manager | pnpm 10               | corepack                                                            |
| Test            | Jest 30 (`@swc/jest`) | unit / integration / e2e 3계층                                      |

### 핵심 설계 결정 (왜 이렇게)

- **도메인 비종속 + 레퍼런스 1개** — 엔진/골격을 제공하고, `identity`(auth+User/Team/Role)를 "정석 구현 예시"로 둔다. 새 도메인은 이걸 복제·변형한다.
- **타입 안전 설정** — 환경변수는 zod 스키마로 부팅 시 검증. 빈 문자열은 "누락"으로 취급. prod/stage는 약한 시크릿·디버그 노출을 부팅 거부.
- **default-deny 접근제어 — statement 정책 엔진(정책=데이터)** — v1의 하드코딩 역할×액션 매트릭스를 AWS IAM 컨셉(effect/actions/resources/condition, deny-override, 천장=permission boundary)의 statement 문서로 세대 교체. 권한 변경(위임·회수·확장)이 배포 없이 부착 데이터로 가능하고, 전역 bypass(SUPER)는 폐지(전권도 정책 문서). 판정은 DB/Redis 무의존 **순수 함수 evaluate**(2관문: `천장 ∩ (역할∪개인)`) — 가드(실물 미로드)와 서비스(실물 속성)가 같은 판정기를 부르는 **2-pass 계약**을 allow-관대/deny-보수 비대칭과 3값 condition으로 sound하게 유지. "조건부 문서가 무제한 권한이 되는" 오용은 레지스트리(append-only)·컴파일 타임 불변식·zod 저장 관문이 구조적으로 차단. 목록 인가는 정책을 집합 대수로 컴파일해 WHERE로 주입.
- **세션 원장(감사 축)** — Redis 기반 RT rotation·재사용 탐지·epoch 위에 `user_sessions` DB 원장을 얹었다("판정은 Redis, 원장은 감사"). 로그인 원장 기록 실패는 발급 family를 되물리는 보상 처리(고아 세션 차단), 원장의 AT jti로 기기별 강제 로그아웃, RT는 sha256 해시만 저장.
- **3경로 쿼리 전략** — 쓰기/단건은 MikroORM, 복잡 조회는 Kysely, 도메인 간 읽기는 ReadService.
- **기계 강제 컨벤션** — 레이어 경계·마이그레이션 드리프트·lint/format을 사람이 아니라 CI/훅이 막는다.
- **컨벤션 룰 레지스트리 + guards MCP 서버** — 규범 조항을 산문이 아니라 데이터(`docs/convention/rules.yml`, 룰마다 강제 수단 선언)로 두고, 검증기(depcruise·드리프트 가드)와 함께 MCP 도구로 노출한다(`scripts/mcp/server.mjs`, read-only). AI 리뷰어가 컨벤션을 추측하지 않고 룰 ID로 인용하며, 레지스트리↔설정 드리프트는 `pnpm rules:check`가 막는다.
- **LLM 심사 계층(review_diff) + eval 하네스** — 기계 강제가 불가능한 룰(`enforcement: review-only`)만 Claude API가 심사한다(결정적으로 잡히는 룰은 LLM에 보내지 않는 계층 분리). 출력은 tool_use 강제 스키마로 룰 ID에 귀속되고, 레지스트리에 없는 ID는 서버가 ungrounded로 격리한다(`scripts/mcp/lib/llm.mjs`). 심사 품질은 위반을 심은 diff·클린 diff 픽스처 20개로 측정한다(`pnpm mcp:eval` — precision/recall, `scripts/mcp/eval/`). `ANTHROPIC_API_KEY` 없으면 우아하게 스킵되며 CI는 시크릿 없이 그린이다.
- **AI 협업 하네스** — "누가 작업해도 같은 품질"이 나오도록 시스템 프롬프트·스킬·서브에이전트·훅을 구조화.

---

## 빠른 시작

```bash
pnpm install          # 의존성 (corepack pnpm 10)
# .env 는 git에 없다(시크릿) — 팀에 값을 요청한다. (.env.test 는 committed, 로컬호스트 전용)
pnpm docker:up        # PostgreSQL + Redis (+ app)
pnpm start:dev        # 개발 서버 (watch + type-check + SWC, 기동 전 Swagger metadata 자동 생성)
```

- **API 문서**: `/api/docs` (Swagger UI) · `/api/docs/swagger.json` (orval 코드젠 입력)
- **헬스체크**: `/api/health-check` · `/api/health-check/full`(DB·Redis 검증)
- **테스트**: `pnpm test` (unit) · `pnpm test:integration` · `pnpm test:e2e` (docker 필요, `.env.test`)

> 처음 5분: `pnpm install` → `.env` 받기 → `pnpm docker:up` → `pnpm start:dev` → `/api/docs` → `pnpm test`

---

## 프로젝트 구조 & 폴더 원칙

```text
backend-template/
├── src/            애플리케이션 코드
├── tests/          3계층 테스트 (unit/integration/e2e + _utils)
├── docs/           컨벤션 / PRD / 기술부채 문서
├── scripts/        빌드·검증·자동화 스크립트
├── migrations/     DB 마이그레이션 (backend_template_migrations 테이블)
├── .claude/        AI 협업 하네스 (커맨드·에이전트·훅·설정)
└── .github/        CI 워크플로
```

### `src/` 레이어 — 의존 방향은 위→아래만

```text
src/
├── main.ts                  # 엔트리포인트 (require 순서: reflect-metadata → tracing → bootstrap)
├── bootstrap.ts             # Nest 앱 초기화 (전역 필터/파이프/CORS/helmet/throttle/shutdown)
├── app.module.ts            # 루트 모듈 (전역 가드/인터셉터 + 인프라·도메인 모듈 등록)
├── config/                  # zod 환경변수 스키마 + 네임스페이스 config
├── common/                  # DI 없이 import만으로 쓰는 순수 유틸 (도메인 모름)
│   ├── base/                #   BaseEntity, BaseRepository, 응답 래퍼 R.*
│   ├── config/              #   공통 설정 헬퍼
│   ├── constants/           #   전역 상수
│   ├── decorators/          #   @Public() 등 공통 데코레이터
│   ├── exceptions/          #   HTTP 예외 베이스 (exception 팩토리의 토대)
│   ├── types/               #   공용 타입
│   ├── utils/               #   쿠키·시간·마스킹 등 단일 유틸
│   └── validator/           #   공통 검증 로직
├── core/                    # 앱 전역 DI 인프라 (도메인 모름, lib만 의존 허용)
│   ├── auth/                #   전역 AuthGuard (Tier0 인증 + blocklist)
│   ├── cron/                #   크론 잡 추상 베이스
│   ├── filters/             #   전역 예외 필터 (통일 에러 포맷)
│   ├── interceptors/        #   요청 컨텍스트·통일 응답 인터셉터
│   ├── logger/              #   FrameworkLogger (console.* 금지)
│   └── tracing/             #   OpenTelemetry 트레이싱
├── lib/                     # 외부 시스템 연동 인프라
│   ├── access-control/      #   statement 정책 엔진 (가드/데코레이터/matchers/순수 함수 evaluate)
│   ├── database/            #   MikroORM 설정·네이밍 전략·시드·마이그레이션 러너
│   ├── redis/               #   Redis 클라이언트 (graceful degradation safe*)
│   ├── session/             #   세션 관리
│   ├── mail/                #   메일 발송 (기본 콘솔 드라이버)
│   └── storage/             #   파일 스토리지 (기본 noop 드라이버)
└── modules/                 # 비즈니스 도메인 — 새 도메인은 여기에
    ├── auth/                #   인증(토큰/세션) — Compact Feature 예시
    └── identity/            #   User/Team/Role + 정책/부착/세션 원장 — statement 엔진 레퍼런스
```

### 새 코드를 어디 둘지 (배치 기준)

1. DI 없이 import만으로 재사용 가능한 순수 유틸인가? → `common/`
2. 앱 전역에서 쓰는 가드·인터셉터·로거·필터·크론인가? → `core/`
3. DB·Redis·Mail·Storage·외부 시스템 연동인가? → `lib/`
4. 특정 비즈니스 유스케이스인가? → `modules/<domain>/`

### 의존성 방향

```mermaid
flowchart TD
    Modules[modules/ 도메인] --> Core[core/ 앱 인프라]
    Modules --> Lib[lib/ 외부 인프라]
    Modules --> Common[common/ 순수 유틸]
    Core --> Lib
    Core --> Common
    Lib --> Common
```

**폴더 배치 원칙** (상세: [01-project-structure](docs/convention/01-project-structure.md), [02-module-rules](docs/convention/02-module-rules.md)):

- **레이어 의존 방향**: `modules → lib → core → common`. 하위는 상위를 모른다. (유일 예외: `core → lib` 허용 — `AuthGuard`가 `lib/access-control` 사용.)
- 이 경계는 `pnpm dep:check`(dependency-cruiser)가 **CI에서 기계 강제**한다 (`no-circular`, `no-cross-module-internals`(타 도메인 entity/repository 직접 import 금지) 등).
- **도메인 우선 배치**: 기능 관련 파일은 레이어가 아니라 **도메인별로** 모은다. `modules/<domain>/` 안에서 역할별 폴더(`controller/service/repository/entity/dto/exception/enum/access`)로 나눈다(Role-Folder 패턴). 작은 모듈은 Compact(평면)도 허용 — 패턴 선택: [03-module-patterns](docs/convention/03-module-patterns.md).
- **bounded context = 1 모듈**: FK로 강결합된 엔티티(User/Team/Role)는 한 모듈(`identity`)에 둔다. 모듈 경계를 넘는 entity/repository 직접 import는 금지(dep:check 차단) → 동기는 imports/exports, 비동기는 이벤트.

### `tests/` 구조

```text
tests/
├── unit/**/*.spec.ts                      # 단위 (DB 불필요, pnpm test)
├── integration/**/*.integration.spec.ts   # 통합 (실제 DB, --runInBand)
├── e2e/**/*.e2e-spec.ts                    # E2E (앱 부팅/경량, 실제 파이프라인)
└── _utils/                                 # 테스트 하네스 (ORM 헬퍼, test-auth.guard, setup)
```

통합/e2e는 `backend_template_test` DB(`.env.test`, committed)에 연결. 상세·주의사항(jest 엔티티 명시 주입, fork-truncate 등): [08-testing](docs/convention/08-testing.md).

---

## 모듈 내부 구조

각 도메인 모듈(`modules/<domain>/`)은 규모에 따라 **Compact Feature** 또는 **Role-Folder** 패턴을 쓴다.
같은 역할 파일이 2개 이상이면 그 역할만 폴더로 승격한다. 패턴 선택 기준: [03-module-patterns](docs/convention/03-module-patterns.md).

### Compact Feature — 작은 도메인 (실제: `modules/auth/`)

```text
modules/auth/
├── auth.module.ts
├── auth.controller.ts
├── auth.service.ts
├── auth-cookie.service.ts      # 보조 서비스 (httpOnly 쿠키)
├── token.service.ts            # AT/RT 발급·검증
├── refresh-token.store.ts      # RT family rotation (Redis)
├── user-credential.port.ts     # DIP 포트 — identity가 어댑터로 구현
├── auth.constants.ts
├── dto/                        # Request/Response DTO
└── exception/                  # 도메인 예외 팩토리
```

### Role-Folder — 규모가 큰 도메인 (실제: `modules/identity/`)

```text
modules/identity/
├── identity.module.ts
├── controller/                 # HTTP 계층
├── service/                    # 비즈니스 로직 + 접근제어 Tier2 호출
├── repository/                 # 데이터 접근 계층
├── entity/                     # MikroORM 엔티티 (User/Team/Role)
├── dto/                        # Request/Response DTO
├── access/                     # statement 판정 배선 (DB source·team→role 해소·캐시 버전 스토어)
├── enum/                       # enum, 상수
└── exception/                  # 도메인 예외 팩토리
```

### 레이어별 역할

| 레이어         | 역할                    | 포함 요소                                       |
| -------------- | ----------------------- | ----------------------------------------------- |
| **Controller** | HTTP 요청/응답 처리     | 라우팅, 인증/인가 데코레이터, DTO 바인딩        |
| **Service**    | 비즈니스 로직, 트랜잭션 | orchestration, 예외 처리, 이벤트 발행, 접근제어 |
| **Repository** | 데이터 영속화           | 조회, 필터, 페이지네이션, populate              |
| **Entity**     | 스키마 + 상태 변경      | 정적 팩토리(`create()`), 캡슐화된 수정 메서드   |

### 데이터 흐름

```mermaid
sequenceDiagram
    participant Client
    participant Controller
    participant Service
    participant Repository
    participant DB as PostgreSQL

    Client->>Controller: HTTP Request
    Controller->>Service: service.method(actor, dto)
    Service->>Service: 접근제어 (Tier2 authorize)
    Service->>Repository: repository.findOne()
    Repository->>DB: SQL Query
    DB-->>Repository: Row
    Repository-->>Service: Entity
    Service-->>Controller: Entity
    Controller-->>Client: R.data(Response DTO)
```

---

## 아키텍처 핵심

### 레이어 책임 (`Controller → Service → Repository → Entity`)

- **Controller**: 라우팅 + request binding만. 비즈니스 로직 없음. 응답은 `R.data`/`R.list`/`R.page`/`R.cursorPage`/`R.empty` envelope.
- **Service**: 유스케이스 진입점·orchestration·트랜잭션 경계 + **접근제어 Tier2 호출**.
- **Repository**: DB 조회/persistence만. 다른 도메인 repository 직접 주입 금지. 페이지네이션은 쿼리 시점 적용.
- **Entity**: `create()` 정적 팩토리 + 명시적 상태 변경 메서드로 캡슐화. 공통은 `BaseEntity`.
- **예외**: 인라인 `throw new HttpException/Error` 금지 → `exception/` 팩토리 상수.

상세: [04-layer-responsibility](docs/convention/04-layer-responsibility.md), [06-naming-and-style](docs/convention/06-naming-and-style.md).

### 응답 & 에러 포맷 (통일 envelope)

모든 응답은 `success` 플래그가 박힌 envelope로 감싼다. 성공은 `R.`\*(`src/common/base/response`), 에러는 전역 필터가 만든다 → FE는 항상 같은 모양을 받는다(orval 타입도 이 모양으로 생성).

```jsonc
// 성공 — R.data(dto)
{ "success": true, "data": { "id": 1, "name": "..." } }
// 목록 — R.list / R.page (offset)
{ "success": true, "data": { "list": [/* ... */], "count": 42 } }
// 커서 페이지 — R.cursorPage (다음 없으면 nextPageCursor 키 자체를 생략)
{ "success": true, "data": { "list": [/* ... */], "nextPageCursor": "eyJ..." } }
// 본문 없음 — R.empty()
{ "success": true }
// 에러 — 전역 필터(http-exception.filter.ts) + exception/ 팩토리 상수
{ "success": false, "error": { "code": "404_USER_NOT_FOUND", "message": "사용자를 찾을 수 없습니다." } }
```

- 에러 `code`는 예외 팩토리(`exception/`)가 정하는 **안정적 문자열**이다 — FE는 `message`(가변)가 아니라 `code`로 분기한다. `code` 변경은 Breaking(→ `/fe-changes`).
- `RESPONSE_DEBUG_DETAIL=true`(dev 전용)면 에러에 `debugDetail`(stack·path·body)이 붙는다. prod/stage는 시크릿 하드닝 게이트가 이 옵션을 부팅 거부한다.
- 응답 envelope는 인터셉터/필터가 자동 처리하므로 컨트롤러는 `R.*`만 반환하면 된다. 상세: [12-observability](docs/convention/12-observability.md).

### 접근제어 — statement 정책 엔진 (default-deny, 정책 부착 기반)

| Tier            | 위치                                    | 질문                                                    | 실패 |
| --------------- | --------------------------------------- | ------------------------------------------------------- | ---- |
| **0 인증**      | `AuthGuard`                             | 토큰 유효 + 강제로그아웃 안 됨? (jti+blocklist+epoch)   | 401  |
| **1 판정(1차)** | `PolicyGuard` + `@Requires(actionCode)` | 부착된 정책 문서가 이 액션을 kind 단위로 허용하나?      | 403  |
| **2 판정(2차)** | service (실물 속성 확정 대조)           | 이 **특정 리소스**의 속성(소유팀 등)까지 대조해도 허용? | 403  |

- 엔진은 `src/lib/access-control/`(도메인 비종속 — 순수 함수 `evaluate`), **레퍼런스 구현은 `src/modules/identity/`**(정책 CRUD/부착 + 판정 배선).
- **판정 공식**: `천장(팀 부착) ∩ (역할 부착 ∪ 개인 부착)` — 관문마다 deny-override + explicit-allow. 천장은 permission boundary(팀 범위 상한).
- **default-deny**: 보호 라우트는 `@Requires` 또는 `@Public()`이 **반드시** 있어야 한다. **전역 bypass 없음** — 전권도 정책 문서(`super_admin`).
- ⚠️ 신뢰 경계: 토큰 발급자는 판정 재료 클레임(`teamId`/`roleId`)을 **DB 기준으로만** 채운다(클라 입력 신뢰 금지).

상세·보안 주의사항: [05-access-control](docs/convention/05-access-control.md).

### 관측성 & 전역 파이프라인

- **로깅**: `FrameworkLogger`(`console.` 금지) — `[caller:line][traceId]` 자동 prefix.
- **트레이싱**: OpenTelemetry(trace 전용). `OTEL_ENABLED=true`일 때 활성. traceId가 로그·응답 헤더(`x-trace-id`)에 동일하게 박혀 로그↔트레이스↔클라이언트가 한 id로 연결.
- **전역 인터셉터/필터**: 요청 컨텍스트 생성·전파, 통일 응답/에러 포맷(민감값 마스킹). 상세: [12-observability](docs/convention/12-observability.md).

### 3경로 쿼리 전략

도메인 내부 CRUD/단건 → **MikroORM** / 복잡 조회·집계 → **Kysely ReadModel**(커넥션 풀 재사용) / 도메인 간 읽기 → **ReadService**. 상세·인덱스 원칙: [10-query-strategy](docs/convention/10-query-strategy.md).

---

## 레퍼런스 모듈: `auth` + `identity`

새 도메인의 본보기. 실제 동작하는 statement 정책 엔진 기반 인증/인가 시스템이다.

### `modules/auth/` — 인증(토큰/세션)

| 엔드포인트           | 접근      | 동작                                                                                                        |
| -------------------- | --------- | ----------------------------------------------------------------------------------------------------------- |
| `POST /auth/login`   | `@Public` | 자격증명 검증(argon2id) → AT/RT 발급 + **세션 원장 기록**(실패 시 보상), httpOnly 쿠키 set. 레이트리밋 5/분 |
| `POST /auth/refresh` | `@Public` | RT 쿠키 검증 → rotation(새 AT/RT). **재사용 탐지 시 family 전체 폐기**                                      |
| `POST /auth/logout`  | `@Public` | AT의 `jti`를 blocklist 등록(`blocked:{jti}`) + RT family 폐기 + **원장 마감** + 쿠키 clear                  |

- 토큰: AT(`typ:'access'`) 15m HS256 + RT(`typ:'refresh'`) 7d. **분리 시크릿** + AuthGuard가 `typ`을 검증해 RT를 access로 오용 불가. Redis family rotation.
- 강제 로그아웃 blocklist(`blocked:{jti}`) — AuthGuard가 매 요청 확인(Tier0). Redis 장애 시 fail-open(AT 단기 가정).
- **brute-force 방어**: IP 레이트리밋(login 5/분) + 계정 단위 lockout(`AUTH_MAX_LOGIN_ATTEMPTS`, Redis) + 로그인 타이밍 평탄화(미존재 이메일도 더미 argon2 검증).
- **CSRF**: 상태변경 요청(POST/PUT/PATCH/DELETE)의 `Origin`을 CORS allowlist와 대조(`bootstrap.ts`). 토큰은 httpOnly 쿠키로만 전달.
- **DIP**: `UserCredentialPort`를 정의하고 User 엔티티는 모른다 → identity가 어댑터로 구현(모듈 결합 회피).

### `modules/identity/` — User / Team / Role + 정책 / 부착 / 세션 원장 (한 bounded context)

| 개념                 | 역할                                                                                        |
| -------------------- | ------------------------------------------------------------------------------------------- |
| **Role**             | 역할(권한군, 예: `RED`/`BLUE`). 정책 부착 대상(역할 기본 부여 축).                          |
| **Team**             | 소속팀(자원 소유 단위 + **천장 부착 대상** — permission boundary). Role 1개에 속함.         |
| **User**             | 소속팀 1개 + 직위(`TeamPosition` — 조직 메타데이터). 개인 정책 부착 대상(팀장 위임의 단위). |
| **Policy**           | statement 문서 저장 단위(jsonb, zod 저장 관문). builtin은 `builtin_key` 불변 식별자.        |
| **PolicyAttachment** | 부여의 유일한 쓰기 지점 — principal 3축(team/role/user) 폴리모픽. 회수=detached(이력 보존). |
| **UserSession**      | 세션 원장(감사 축) — RT sha256 해시·AT jti·기기/IP. 판정은 Redis, 원장은 감사.              |

- **판정 배선**(`access/`): `DbPolicyDocumentSource`(유효 문서 수집) → `CachedPolicyDocumentSource`(천장·역할만 캐시, 버전 카운터+TTL — 개인 부여는 live) → `StatementAccessPolicyProvider`.
- **2차 판정 레퍼런스**: 계정 CRUD·부착·세션 API가 대상 실물 속성(`target.team_id`/`target.user_id`)으로 확정 대조 — 조건부 위임("자기 팀원만")이 관대 발동으로 새지 않게 하는 백스톱.
- 목록은 인가 스코프를 WHERE로 주입(`ListTeamScopeResolver`), cross-team 단건 조회는 404 마스킹(enumeration 차단).
- 테이블: `users`/`teams`/`roles`/`policies`/`policy_attachments`/`user_sessions`, unique는 **partial index**(soft-delete 후 재사용 허용, 활성 부착 중복 차단, family 활성 유일).

---

## 새 도메인 추가하기

`modules/identity/`를 본보기로 삼는다. `/scaffold`(SDD 스킬)로 뼈대를 자동 생성할 수 있고, 수동이면 아래 순서를 따른다.

1. **패턴 선택** — 규모 순 승격: **Compact Feature**(평면, 파일 1~2개) → **Role-Folder**(같은 역할 파일 2개+) → **Domain-Driven**(독립 bounded context 2개+). 기준: [03-module-patterns](docs/convention/03-module-patterns.md). _(Read/Write 분리 `*ReadService`/`*WriteService`는 모듈 구조가 아니라 **서비스 분리** 축 — 조회 로직이 복잡해질 때, [04-layer-responsibility](docs/convention/04-layer-responsibility.md).)_
2. **Entity** (`entity/`) — `BaseEntity` 상속, `create()` 정적 팩토리 + 캡슐화된 상태변경 메서드. 데코레이터는 `@mikro-orm/decorators/legacy`. FK 컬럼엔 `index: true`.
3. **Repository** (`repository/`) — `BaseRepository` 상속. 다른 도메인 repo 직접 주입 금지(dep:check 차단).
4. **DTO** (`dto/`) — 행위별 bundled `*.dto.ts`(Request+Response 한 파일). 클래스명 `행위+대상+Request/Response`, 필드는 JSDoc `@example` + class-validator. union 대신 enum, nullable은 `?:`.
5. **Exception** (`exception/`) — 인라인 `throw` 금지. `src/common/exceptions/http.exception.ts` 기반 팩토리 상수(`XXX_EXCEPTIONS.NOT_FOUND()`). 안정적 `code` 문자열을 정한다.
6. **Service** (`service/`) — 유스케이스 진입점·트랜잭션 경계. **Tier2 접근제어**(`loadAndAuthorize`/`authorize`) 호출. 쓰기 후 필요한 비동기 연계는 이벤트로 emit. 추적 식별자 포함 `FrameworkLogger`.
7. **접근제어** — 액션 코드를 `action.codes.ts` 레지스트리에 **추가**(append-only, 영역=리소스 kind) + 팀 소유 리소스면 `StatementResourcePolicy` 구현(`*.resource-policy.ts` — kind 명명·소유팀 추출) + 목록 스코프(`ListTeamScopeResolver`)를 repository WHERE에 반영. 판정 provider는 identity가 `ACCESS_POLICY_PROVIDER`로 이미 바인딩한다.
8. **Controller** (`controller/`) — 라우팅 + DTO 바인딩만. 보호 라우트마다 `@Requires('<영역>:<동사>')` **또는** `@Public()`(없으면 default-deny 403). 응답은 `R.`\* envelope. 메서드 JSDoc 첫 줄 = orval 함수 설명.
9. **모듈 등록** — `<domain>.module.ts` 작성 후 `src/app.module.ts`에 등록. 동기 의존은 imports/exports, 비동기는 이벤트([02-module-rules](docs/convention/02-module-rules.md)).
10. **마이그레이션** — 로컬은 엔티티 수정 → auto-sync. PR 전 `pnpm migration:create` → SQL 검수 → `pnpm migration:verify`. (엔티티만 바꾸고 마이그레이션 누락 시 CI 차단)
11. **검증** — `pnpm typecheck && pnpm lint:check && pnpm dep:check && pnpm test`. 테스트는 [08-testing](docs/convention/08-testing.md)(unit/integration/e2e).

> 끊김 없는 흐름이 필요하면 PRD부터 `/spec → /issues → /scaffold → 코딩 → /review → /test → /migration → /fe-changes → /commit`(아래 SDD).

---

## 개발 워크플로 (SDD)

```text
PRD → /spec → /issues → /scaffold → 코딩 → /review → /test → /migration → /fe-changes → /commit
(사람) (인터뷰)(Linear) (뼈대)    (구현) (검증)  (테스트) (DB)        (FE공지)     (커밋)
```

`.claude/commands/`의 슬래시 커맨드로 PRD부터 커밋까지 추적이 끊기지 않게 흐른다. 핫픽스는 코딩부터, PR 전엔 `/review`→`/commit`만. 새 세션은 `/status`. → [하네스 구성](.claude/README.md)

### 마이그레이션

```text
로컬(dev): 엔티티 수정 → auto-sync (마이그레이션 파일 없이 빠르게 반복)
PR 전:     pnpm migration:create → SQL 검수 → pnpm migration:verify (임시 Docker DB dry-run)
배포:      pnpm migration:up (stage/prod, pending 있으면 부팅 거부)
```

- **드리프트 가드**(`scripts/check-entity-migration.mjs`): `*.entity.ts` 변경에 마이그레이션 누락 시 — pre-commit 경고, **CI 차단**.
- Idempotent SQL 필수(`IF NOT EXISTS` + 제약은 `pg_constraint` 가드). 상세·Baseline squash: [09-deployment](docs/convention/09-deployment.md).

---

## 하네스 엔지니어링 (`.claude/`)

AI(에이전트)가 팀원처럼 일하도록 모델을 감싸는 실행 환경. "누가 작업해도 같은 품질"이 목표다.

| 층              | 역할                        | 구현                                                                      |
| --------------- | --------------------------- | ------------------------------------------------------------------------- |
| 시스템 프롬프트 | 행동 규칙·DO/DON'T          | `CLAUDE.md` · `docs/convention/`                                          |
| 스킬            | `/명령`으로 반복작업 캡슐화 | `.claude/commands/` (SDD 파이프라인 + `/status`·`/mock-seed`)             |
| 서브에이전트    | 격리 컨텍스트 전문가        | `.claude/agents/` (`convention-reviewer`·`migration-reviewer`, 읽기 전용) |
| 훅              | 자동 실행/주입              | `.claude/hooks/` (SessionStart 컨텍스트 주입, PreToolUse 위험명령 차단)   |
| 가드레일        | 실수 차단                   | husky pre-commit(lint-staged + 드리프트) + CI                             |

상세: [.claude/README.md](.claude/README.md).

---

## 운영 (CI/CD)

**CI** (`.github/workflows/ci.yml`, PR→main, 하나라도 실패 시 차단):

```text
드리프트 체크 → install → lint:check → format:check → typecheck → dep:check → build
→ test(unit) → test:integration → test:e2e
```

**CD** (main 머지): `build → migrate → up → health check`. pending 마이그레이션이 있으면 stage/prod 부팅 거부.

| 환경              | APP_ENV        | DB 스키마                              |
| ----------------- | -------------- | -------------------------------------- |
| 로컬              | `dev`          | 엔티티 auto-sync                       |
| 스테이징/프로덕션 | `stage`/`prod` | migration guard + 시크릿 하드닝 게이트 |

> `**APP_ENV`를 모든 배포에 명시한다. 시크릿 하드닝(약한 `JWT_SECRET`/`REFRESH_TOKEN_SECRET`·`COOKIE_SECURE`·`RESPONSE_DEBUG_DETAIL`·`TRUST_PROXY`)은 prod/stage에서만 작동한다.

---

## 개발 스크립트

### 개발 서버 & 빌드

| 스크립트           | 설명                                                             |
| ------------------ | ---------------------------------------------------------------- |
| `pnpm start:dev`   | 개발 서버 (watch + type-check + SWC, 기동 전 metadata 자동 생성) |
| `pnpm start:debug` | 디버그 모드 개발 서버                                            |
| `pnpm start:prod`  | prod 런타임으로 `dist/main.js` 실행                              |
| `pnpm build`       | 프로덕션 빌드 (nest build + metadata SWC 컴파일)                 |
| `pnpm typecheck`   | 타입 체크 (`tsc --noEmit`)                                       |
| `pnpm metadata`    | Swagger 메타데이터(`src/metadata.ts`) 생성                       |

### 마이그레이션 & 데이터

| 스크립트                 | 설명                                    |
| ------------------------ | --------------------------------------- |
| `pnpm migration:create`  | 엔티티 변경 기준 마이그레이션 생성      |
| `pnpm migration:verify`  | 임시 Docker DB에서 마이그레이션 dry-run |
| `pnpm migration:up`      | 마이그레이션 실행                       |
| `pnpm migration:down`    | 마이그레이션 롤백                       |
| `pnpm migration:list`    | 적용된 마이그레이션 목록                |
| `pnpm migration:pending` | 미실행 마이그레이션 확인                |
| `pnpm migration:fresh`   | 전체 재실행 (로컬 초기화용)             |
| `pnpm seed`              | core 시드 실행                          |
| `pnpm mock:seed`         | faker mock 시드 (dev 전용)              |

### 코드 품질 & 테스트

| 스크립트                | 설명                                  |
| ----------------------- | ------------------------------------- |
| `pnpm lint`             | ESLint 검사 (자동 수정)               |
| `pnpm lint:check`       | ESLint 검사 (수정 없음, CI용)         |
| `pnpm format`           | Prettier 포맷팅                       |
| `pnpm format:check`     | Prettier 포맷 검사 (CI용)             |
| `pnpm dep:check`        | 레이어 경계 검사 (dependency-cruiser) |
| `pnpm doc:check`        | 컨벤션 문서 참조 정합성 검사          |
| `pnpm config:check`     | 설정 정합성 검사                      |
| `pnpm rules:check`      | 룰 레지스트리↔설정 드리프트 검사      |
| `pnpm test`             | 단위 테스트 (DB 불필요)               |
| `pnpm test:watch`       | 단위 테스트 watch 모드                |
| `pnpm test:cov`         | 테스트 커버리지 리포트                |
| `pnpm test:integration` | 통합 테스트 (실제 DB, 순차 실행)      |
| `pnpm test:e2e`         | E2E 테스트 (앱 부팅, 순차 실행)       |

### guards MCP (AI 리뷰 도구)

| 스크립트         | 설명                                                                                |
| ---------------- | ----------------------------------------------------------------------------------- |
| `pnpm mcp:serve` | guards MCP 서버 실행 (stdio, `.mcp.json` 등록용)                                    |
| `pnpm mcp:smoke` | 전 도구(8종) 스모크 — 키 불필요, CI에서 실행                                        |
| `pnpm mcp:eval`  | `review_diff` 심사 품질 측정 (픽스처 20종 precision/recall, ANTHROPIC_API_KEY 필요) |

### 로컬 인프라 (Docker)

| 스크립트               | 설명                            |
| ---------------------- | ------------------------------- |
| `pnpm docker:up`       | PostgreSQL + Redis (+ app) 시작 |
| `pnpm docker:up:build` | 이미지 재빌드 후 시작           |
| `pnpm docker:logs`     | app 로그 follow                 |
| `pnpm docker:down`     | 컨테이너 중지                   |
| `pnpm docker:clean`    | 컨테이너 + 볼륨(데이터) 정리    |

---

## 문서

| 문서                                          | 내용                                                   |
| --------------------------------------------- | ------------------------------------------------------ |
| [CLAUDE.md](CLAUDE.md)                        | 프로젝트 핵심 원칙(DO/DON'T) + 명령어                  |
| [docs/convention/](docs/convention/README.md) | 코딩 컨벤션 13종 (구조·레이어·접근제어·테스트·배포 등) |
| [docs/prd/](docs/prd/)                        | PRD/스펙 템플릿 (SDD 입력)                             |
| [docs/tech-debt/](docs/tech-debt/README.md)   | 의도적으로 미뤄둔 것 + 처리 트리거                     |
| [.claude/README.md](.claude/README.md)        | AI 협업 하네스 구성                                    |

## 명령어 (요약)

| 작업                   | 명령                                                            |
| ---------------------- | --------------------------------------------------------------- |
| 개발 / 빌드 / 타입체크 | `pnpm start:dev` · `pnpm build` · `pnpm typecheck`              |
| 린트 / 포맷 / 경계검사 | `pnpm lint` · `pnpm format` · `pnpm dep:check`                  |
| 테스트                 | `pnpm test` · `pnpm test:integration` · `pnpm test:e2e`         |
| 마이그레이션           | `pnpm migration:create` · `:verify` · `:up` · `:down` · `:list` |
| 시드 / 로컬 인프라     | `pnpm seed` · `pnpm mock:seed` · `pnpm docker:up` / `:down`     |

---

새 도메인을 추가할 때는 [docs/convention/README.md](docs/convention/README.md)부터 읽고, `modules/identity/`를 본보기로 삼는다.
