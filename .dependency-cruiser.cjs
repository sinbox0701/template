/**
 * dependency-cruiser — 모듈 경계 fitness function.
 *
 * docs/convention/01-project-structure.md / 02-module-rules.md / 04-layer-responsibility.md
 * 의 경계 규칙을 의존 그래프 수준에서 자동 집행한다. ESLint(문법)가 못 잡는
 * "A 모듈이 B 모듈의 repository를 직접 import" 같은 경계 침식을 CI에서 차단한다.
 *
 * 강제하는 것 (아래 forbidden 규칙이 실제로 막는 것):
 *   1) 역의존 금지: 하위 레이어(common/core/lib)가 modules를 import 못 한다.
 *   2) 모듈 간 내부 침투 금지: 타 도메인의 entity/repository/service 직접 import 금지
 *      (도메인 간 읽기는 그 도메인이 공개한 *-read.service.ts만, 쓰기 연계는 이벤트).
 *   3) common은 순수 유지: core/lib에 대한 런타임 결합 지양 (warn).
 *   4) 모듈 내부 레이어 방향: 같은 모듈 안에서 controller→service→repository→entity 단방향.
 *      역방향(entity→service 등)과 건너뛰기(controller→repository/entity)를 금지한다
 *      (04-layer-responsibility.md — controller가 repository 직행 시 service 2차 판정 우회).
 *   5) 모듈 공개면: 타 모듈 접근은 public 배럴(index.ts)과 포트 계약(*.port.ts)로만.
 *      내부 파일 deep import 금지. 자기 모듈의 배럴 import도 금지(배럴 순환 → 주입 시점 undefined).
 *      포트를 배럴 밖에 두는 이유: 상호 참조 모듈(auth↔identity)이 배럴로 포트를 가져가면
 *      index 순환이 생긴다 — 포트는 파일명이 곧 공개 계약 선언 (02-module-rules.md).
 *
 * 주의: 이건 "modules → lib → core → common" 같은 단계 체인을 강제하는 게 아니다.
 *   modules는 common/core/lib를 모두 자유롭게 import한다. 막는 것은 (a) 위로 향하는 의존과
 *   (b) 다른 모듈 내부로의 침투뿐이다. 레이어 간 허용 방향은 "아래로만".
 *   (core → lib 는 허용: AuthGuard가 lib/access-control 사용.)
 *
 * 실행: pnpm dep:check
 */
module.exports = {
  forbidden: [
    {
      name: 'no-circular',
      comment: '순환 의존은 모듈 경계 붕괴의 신호다. 공통 부분을 아래 레이어로 내리거나 이벤트로 분리하라.',
      severity: 'error',
      from: {},
      to: { circular: true },
    },
    {
      name: 'no-common-to-modules',
      comment: 'common(순수 유틸)은 도메인(modules)을 알면 안 된다.',
      severity: 'error',
      from: { path: '^src/common/' },
      to: { path: '^src/modules/' },
    },
    {
      name: 'no-core-to-modules',
      comment: 'core(앱 전역 인프라)는 특정 도메인(modules)에 의존하면 안 된다.',
      severity: 'error',
      from: { path: '^src/core/' },
      to: { path: '^src/modules/' },
    },
    {
      name: 'no-lib-to-modules',
      comment: 'lib(외부 인프라)은 도메인(modules)에 의존하면 안 된다.',
      severity: 'error',
      from: { path: '^src/lib/' },
      to: { path: '^src/modules/' },
    },
    {
      name: 'no-cross-module-internals',
      comment:
        '다른 도메인의 repository/entity를 직접 import 금지. 도메인 간 읽기는 해당 도메인의 ReadService, ' +
        '쓰기 연계는 이벤트를 사용하라 (04-layer-responsibility.md / 10-query-strategy.md).',
      severity: 'error',
      from: { path: '^src/modules/([^/]+)/' },
      to: {
        path: '^src/modules/([^/]+)/.+\\.(repository|entity)\\.ts$',
        pathNot: '^src/modules/$1/',
      },
    },
    {
      name: 'no-cross-module-services',
      comment:
        '다른 도메인의 service를 직접 import 금지(ReadService 제외). 도메인 간 읽기는 그 도메인이 공개한 ' +
        '*ReadService(`*-read.service.ts`)만 주입하고, 쓰기 연계는 이벤트를 사용하라. service를 무분별하게 ' +
        '가로질러 부르면 모듈 경계가 붕괴된다 (04-layer-responsibility.md / 10-query-strategy.md).',
      severity: 'error',
      from: { path: '^src/modules/([^/]+)/' },
      to: {
        // 타 도메인의 *.service.ts. 같은 모듈 내부와 읽기 전용 *-read.service.ts(공개 읽기 API)는 예외.
        path: '^src/modules/([^/]+)/.+\\.service\\.ts$',
        pathNot: ['^src/modules/$1/', '[-.]read\\.service\\.ts$'],
      },
    },
    {
      name: 'no-entity-to-upper',
      comment:
        '엔티티는 아무것도 모른다. 같은 모듈의 service/controller/repository import 금지 (04-layer-responsibility.md).',
      severity: 'error',
      from: { path: '^src/modules/([^/]+)/.+\\.entity\\.ts$' },
      to: { path: '^src/modules/$1/.+\\.(service|controller|repository)\\.ts$' },
    },
    {
      name: 'no-repository-to-upper',
      comment: '리포지토리는 엔티티만 안다. 같은 모듈의 service/controller import 금지 (04-layer-responsibility.md).',
      severity: 'error',
      from: { path: '^src/modules/([^/]+)/.+\\.repository\\.ts$' },
      to: { path: '^src/modules/$1/.+\\.(service|controller)\\.ts$' },
    },
    {
      name: 'no-controller-to-repository',
      comment:
        '컨트롤러는 서비스만 경유한다. 같은 모듈의 repository/entity/source/store 직접 import 금지 — ' +
        'repository류 직행은 service의 2차 판정(loadAndAuthorize 등)을 우회한다 (04/05, source·store는 repository-인접 계층).',
      severity: 'error',
      from: { path: '^src/modules/([^/]+)/.+\\.controller\\.ts$' },
      to: { path: '^src/modules/$1/.+\\.(repository|entity|source|store)\\.ts$' },
    },
    {
      name: 'no-service-to-controller',
      comment:
        '서비스는 컨트롤러를 모른다. HTTP 관심사가 도메인 로직으로 역류하는 것 금지 (04-layer-responsibility.md).',
      severity: 'error',
      from: { path: '^src/modules/([^/]+)/.+\\.service\\.ts$' },
      to: { path: '^src/modules/$1/.+\\.controller\\.ts$' },
    },
    {
      name: 'no-cross-module-deep-import',
      comment:
        '타 모듈은 public 배럴(index.ts) 또는 포트 계약(*.port.ts)로만 접근한다. 내부 파일 deep import는 ' +
        '모듈의 모든 파일을 사실상 공개 API로 만든다 (02-module-rules.md).',
      severity: 'error',
      from: { path: '^src/modules/([^/]+)/' },
      to: {
        path: '^src/modules/[^/]+/.+',
        pathNot: [
          '^src/modules/$1/', // 같은 모듈 내부는 자유
          '^src/modules/[^/]+/index\\.ts$', // 타 모듈의 배럴은 허용
          '^src/modules/[^/]+/[^/]+\\.port\\.ts$', // 포트 계약은 deep import 허용 (배럴 순환 방지)
        ],
      },
    },
    {
      name: 'no-app-root-deep-import',
      comment:
        '합성 루트(app.module 등 src 루트 파일)도 모듈 접근은 배럴/포트 경유만 — 배럴을 우회하는 구멍을 남기지 않는다.',
      severity: 'error',
      // metadata.ts는 Swagger 메타데이터 생성물(gitignore) — 컨트롤러/DTO 전수 참조가 정상이라 제외.
      from: { path: '^src/[^/]+\\.ts$', pathNot: '^src/metadata\\.ts$' },
      to: {
        path: '^src/modules/[^/]+/.+',
        pathNot: ['^src/modules/[^/]+/index\\.ts$', '^src/modules/[^/]+/[^/]+\\.port\\.ts$'],
      },
    },
    {
      name: 'no-self-barrel-import',
      comment:
        '자기 모듈의 index.ts import 금지 — 배럴 경유 순환은 데코레이터 평가 시점에 undefined 주입으로 나타나는 ' +
        'NestJS 대표 함정이다. 같은 모듈 내부는 구체 파일 경로로 import한다.',
      severity: 'error',
      from: { path: '^src/modules/([^/]+)/(?!index\\.ts)' },
      to: { path: '^src/modules/$1/index\\.ts$' },
    },
    {
      name: 'no-common-to-app-layers',
      comment:
        'common은 core/lib에 의존하지 않는 순수 레이어가 이상적이다. 런타임 결합만 거버넌스하며, ' +
        '앰비언트 타입 증강(*.d.ts: 예) express Request.user에 AuthSubject 주입)은 런타임 결합이 ' +
        '아니므로 제외한다. 새 코드에서 런타임 결합을 늘리지 말 것.',
      severity: 'warn',
      from: { path: '^src/common/', pathNot: '\\.d\\.ts$' },
      to: { path: '^src/(core|lib)/' },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: 'tsconfig.json' },
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default', 'types'],
      extensions: ['.ts', '.js', '.json'],
    },
    includeOnly: '^src/',
  },
};
