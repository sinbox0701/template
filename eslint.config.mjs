import tseslint from 'typescript-eslint';
import prettierConfig from 'eslint-config-prettier';
import unusedImports from 'eslint-plugin-unused-imports';
import simpleImportSort from 'eslint-plugin-simple-import-sort';

import local from './eslint-rules/index.mjs';

export default [
  ...tseslint.configs.recommended,
  prettierConfig,

  // ── 기본 룰 (전체 *.ts) ──
  {
    files: ['**/*.ts'],
    languageOptions: {
      parserOptions: {
        project: './tsconfig.json',
        tsconfigRootDir: import.meta.dirname,
      },
    },
    plugins: {
      'unused-imports': unusedImports,
      'simple-import-sort': simpleImportSort,
    },
    rules: {
      '@typescript-eslint/explicit-function-return-type': 'off',
      '@typescript-eslint/explicit-module-boundary-types': 'off',
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unused-vars': 'off',
      '@typescript-eslint/require-await': 'warn',

      eqeqeq: ['error', 'always', { null: 'ignore' }],

      // ── console.log 차단: FrameworkLogger 사용 강제 ──
      // 부트스트랩 실패 등 logger 초기화 이전 경로의 console.error만 허용한다.
      // 참조: docs/convention/06-naming-and-style.md
      'no-console': ['error', { allow: ['error'] }],

      'unused-imports/no-unused-imports': 'warn',
      'unused-imports/no-unused-vars': [
        'warn',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          ignoreRestSiblings: true,
        },
      ],

      'simple-import-sort/imports': [
        'warn',
        {
          groups: [
            ['^node:'],
            ['^@nestjs', '^@mikro-orm'],
            ['^@?\\w'],
            ['^@/'],
            ['^@shared/', '^@lib/'],
            ['^\\.\\./'],
            ['^\\./', '^\\.'],
          ],
        },
      ],
      'simple-import-sort/exports': 'warn',

      // ── Rule 3b: @mikro-orm/decorators (non-legacy) import 금지 ──
      // v7에서는 @mikro-orm/decorators/legacy를 사용해야 한다.
      // 참조: docs/convention/04-layer-responsibility.md
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: '@mikro-orm/decorators',
              message:
                '@mikro-orm/decorators 대신 @mikro-orm/decorators/legacy를 사용하세요. 참조: docs/convention/04-layer-responsibility.md',
            },
          ],
        },
      ],

      // ── Rule 4: unwrap() 사용 경고 ──
      'no-restricted-syntax': [
        'warn',
        {
          selector: "CallExpression[callee.property.name='unwrap']",
          message:
            'unwrap() 사용을 지양하세요. PK만 필요하면 ref.id, 필드가 필요하면 getEntity()를 사용하세요. 참조: docs/convention/04-layer-responsibility.md',
        },
      ],
    },
  },

  // ── Rule 1: Exception factory 사용 강제 (service/handler만) ──
  {
    files: ['**/*.service.ts', '**/*.handler.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: "NewExpression[callee.name='HttpException']",
          message: '인라인 예외 생성 금지. exception/ 폴더의 예외 팩토리를 사용하세요.',
        },
        {
          selector: "NewExpression[callee.name='BadRequestException']",
          message: '인라인 예외 생성 금지. exception/ 폴더의 예외 팩토리를 사용하세요.',
        },
        {
          selector: "NewExpression[callee.name='NotFoundException']",
          message: '인라인 예외 생성 금지. exception/ 폴더의 예외 팩토리를 사용하세요.',
        },
        {
          selector: "NewExpression[callee.name='ForbiddenException']",
          message: '인라인 예외 생성 금지. exception/ 폴더의 예외 팩토리를 사용하세요.',
        },
        {
          selector: "NewExpression[callee.name='UnauthorizedException']",
          message: '인라인 예외 생성 금지. exception/ 폴더의 예외 팩토리를 사용하세요.',
        },
        {
          selector: "NewExpression[callee.name='ConflictException']",
          message: '인라인 예외 생성 금지. exception/ 폴더의 예외 팩토리를 사용하세요.',
        },
        {
          selector: "CallExpression[callee.property.name='unwrap']",
          message: 'unwrap() 사용을 지양하세요. PK만 필요하면 ref.id, 필드가 필요하면 getEntity()를 사용하세요.',
        },
      ],
    },
  },

  // ── Rule 1 + Rule 2: Controller 전용 ──
  {
    files: ['**/*.controller.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: "MemberExpression[object.type='ThisExpression'][property.name=/.*[Rr]epo(sitory)?$/]",
          message: 'Controller에서 Repository 직접 호출 금지. Service를 통해 접근하세요.',
        },
        {
          selector: "NewExpression[callee.name='HttpException']",
          message: '인라인 예외 생성 금지. exception/ 폴더의 예외 팩토리를 사용하세요.',
        },
        {
          selector: "NewExpression[callee.name='BadRequestException']",
          message: '인라인 예외 생성 금지. exception/ 폴더의 예외 팩토리를 사용하세요.',
        },
        {
          selector: "NewExpression[callee.name='NotFoundException']",
          message: '인라인 예외 생성 금지. exception/ 폴더의 예외 팩토리를 사용하세요.',
        },
        {
          selector: "NewExpression[callee.name='ForbiddenException']",
          message: '인라인 예외 생성 금지. exception/ 폴더의 예외 팩토리를 사용하세요.',
        },
        {
          selector: "NewExpression[callee.name='UnauthorizedException']",
          message: '인라인 예외 생성 금지. exception/ 폴더의 예외 팩토리를 사용하세요.',
        },
        {
          selector: "NewExpression[callee.name='ConflictException']",
          message: '인라인 예외 생성 금지. exception/ 폴더의 예외 팩토리를 사용하세요.',
        },
        {
          selector: "CallExpression[callee.property.name='unwrap']",
          message: 'unwrap() 사용을 지양하세요.',
        },
      ],
    },
  },

  // ── Rule 5+6: DTO 파일 규칙 (@ApiProperty 금지 · unwrap 금지 · `| null` 유니온 금지) ──
  // ⚠️ 이 블록을 쪼개지 말 것. flat config 는 같은 rule id 를 병합하지 않고 **마지막 블록이 앞을 덮는다** —
  // 별도 블록으로 나누면 앞 블록의 셀렉터가 조용히 죽는다("가드가 있다"와 "가드가 산다"는 다르다).
  // (같은 이유로 controller/service 블록도 기본 블록의 unwrap 셀렉터를 매번 재선언한다.)
  // `| null` 금지 이유: orval 이 FE 타입을 생성할 때 `T | null` 과 `T | undefined` 가 서로 다른 타입으로
  // 갈라져 소비측 분기가 늘기 때문이다. 참조: docs/convention/06-naming-and-style.md
  {
    files: ['**/*.dto.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: 'TSUnionType > TSNullKeyword',
          message:
            'DTO에서 `| null` 유니온 금지. nullable은 `?:` optional로 표현하세요 (orval 호환). 참조: docs/convention/06-naming-and-style.md',
        },
        {
          selector: "Decorator[expression.callee.name='ApiProperty']",
          message:
            '@ApiProperty() 사용 금지. class-validator 데코레이터와 JSDoc을 사용하세요. 참조: docs/convention/06-naming-and-style.md',
        },
        {
          selector: "CallExpression[callee.property.name='unwrap']",
          message: 'unwrap() 사용을 지양하세요.',
        },
      ],
    },
  },

  // ── Rule 7: `.request.ts`/`.response.ts` 파일 생성 금지 ──
  // DTO는 행위별 bundled `.dto.ts` 한 파일에 Request+Response를 함께 둔다.
  // 파일 존재 자체가 위반이므로 Program 노드에서 잡는다.
  // 참조: docs/convention/06-naming-and-style.md
  {
    files: ['**/*.request.ts', '**/*.response.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: 'Program',
          message:
            'DTO 파일 분리 금지. Request/Response를 행위별 bundled `.dto.ts` 한 파일에 두세요 (예: `create-user.dto.ts`). 참조: docs/convention/06-naming-and-style.md',
        },
      ],
    },
  },

  // ── Rule 8: 파일명 ↔ 클래스명 일치 ──
  // dep-cruiser 레이어 규칙과 모듈 배럴 규칙이 파일명 접미사만 보고 판정하므로,
  // 접미사 규율이 무너지면 그 규칙들이 조용히 무력화된다. 이 룰이 그 전제를 지킨다.
  {
    files: ['src/**/*.ts'],
    plugins: { local },
    rules: {
      'local/filename-class-match': [
        'error',
        {
          suffixes: [
            'controller',
            'service',
            'repository',
            'entity',
            'store',
            'source',
            'cron',
            'read-model',
            'adapter',
            'resource-policy',
            'handler',
            'guard',
            'module',
            'filter',
            'interceptor',
          ],
          // `user.entity.ts` → `User` (도메인 이름). `base.entity.ts` → `BaseEntity`도 함께 허용.
          bareNameAllowed: ['entity'],
        },
      ],
    },
  },

  // ── 모듈 public 배럴: export * 금지 (공개면은 named export로만 — 의도 없는 공개 확장 차단) ──
  {
    files: ['src/modules/*/index.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: 'ExportAllDeclaration',
          message:
            '모듈 배럴에서 export * 금지 — 무엇이 공개되는지 배럴만 봐도 보이도록 named export를 사용하세요 (02-module-rules.md).',
        },
      ],
    },
  },

  // ── Rule 3a: EntityManager/FilterQuery는 @mikro-orm/postgresql에서 import ──
  {
    files: ['**/*.ts'],
    ignores: ['**/seed/**', '**/setup.ts', '**/run-migrations.ts', '**/migration-baseline.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: '@mikro-orm/decorators',
              message: '@mikro-orm/decorators 대신 @mikro-orm/decorators/legacy를 사용하세요.',
            },
            {
              name: '@mikro-orm/core',
              importNames: ['EntityManager', 'FilterQuery'],
              message: 'EntityManager, FilterQuery는 @mikro-orm/postgresql에서 import하세요.',
            },
          ],
        },
      ],
    },
  },

  {
    ignores: ['dist/**', 'node_modules/**', 'eslint.config.mjs', 'src/metadata.ts'],
  },
];
