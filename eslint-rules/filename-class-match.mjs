/**
 * 파일명 ↔ 클래스명 일치
 *
 * `user.service.ts` 는 `UserService` 를, `team-roster.read-model.ts` 는 `TeamRosterReadModel` 을
 * export 해야 한다. 접미사 규율이 무너지면 이걸 전제로 도는 규칙들이 같이 무너진다 —
 * dep-cruiser 레이어 규칙(`.controller/.service/.repository/.entity`)과 모듈 배럴 규칙이
 * 전부 파일명 접미사만 보고 판정하기 때문이다.
 *
 * 검사 대상은 옵션 `suffixes` 로 명시한 접미사뿐이다. `.dto.ts` 처럼 클래스명이 파일명과
 * 의도적으로 다른 종류(bundled DTO: `행위+대상+Request/Response`)는 대상이 아니다.
 *
 * 참조: docs/convention/06-naming-and-style.md
 */

/** kebab/snake 세그먼트를 PascalCase로. `read-model` → `ReadModel` */
function toPascalCase(segment) {
  return segment
    .split(/[-_]/)
    .filter(Boolean)
    .map((word) => word[0].toUpperCase() + word.slice(1))
    .join('');
}

export default {
  meta: {
    type: 'problem',
    docs: {
      description: '파일명과 export 클래스명이 일치하는지 검사한다 (접미사 규율 보호).',
    },
    schema: [
      {
        type: 'object',
        properties: {
          /** 검사할 파일 접미사 목록. 예: ['service', 'controller'] */
          suffixes: { type: 'array', items: { type: 'string' } },
          /**
           * 접미사를 뗀 이름만으로도 통과시킬 접미사 목록.
           * 엔티티가 여기 해당한다 — `user.entity.ts` 의 클래스는 `User`(도메인 이름)지 `UserEntity` 가 아니다.
           * `base.entity.ts` → `BaseEntity` 처럼 접미사가 붙은 형태도 함께 허용한다.
           */
          bareNameAllowed: { type: 'array', items: { type: 'string' } },
        },
        additionalProperties: false,
      },
    ],
    messages: {
      mismatch:
        '파일명과 클래스명이 어긋납니다. `{{filename}}` 은 `{{expected}}` 를 export해야 하는데 `{{actual}}` 뿐입니다. 파일명 접미사는 dep-cruiser 레이어 규칙·모듈 배럴 규칙의 판정 근거입니다. 참조: docs/convention/06-naming-and-style.md',
    },
  },

  create(context) {
    const filename = (context.filename ?? context.getFilename()).split(/[\\/]/).pop() ?? '';
    const parsed = /^(.+)\.([a-z0-9-]+)\.ts$/.exec(filename);
    if (!parsed) return {};

    const [, baseName, suffix] = parsed;
    const options = context.options[0] ?? {};
    const suffixes = options.suffixes ?? [];
    if (!suffixes.includes(suffix)) return {};

    const withSuffix = toPascalCase(baseName) + toPascalCase(suffix);
    const expected = (options.bareNameAllowed ?? []).includes(suffix)
      ? [withSuffix, toPascalCase(baseName)]
      : [withSuffix];

    const exported = [];

    /** `export class X` / `export default class X` 만 본다 (내부 전용 클래스는 자유). */
    function collect(node) {
      const parentType = node.parent?.type;
      if (parentType !== 'ExportNamedDeclaration' && parentType !== 'ExportDefaultDeclaration') return;
      if (node.id?.name) exported.push(node);
    }

    return {
      ClassDeclaration: collect,

      'Program:exit'() {
        if (exported.length === 0) return; // 클래스를 export하지 않는 파일은 이 룰의 관심사가 아니다
        if (exported.some((node) => expected.includes(node.id.name))) return;

        context.report({
          node: exported[0].id,
          messageId: 'mismatch',
          data: {
            filename,
            expected: expected.join(' 또는 '),
            actual: exported.map((node) => node.id.name).join(', '),
          },
        });
      },
    };
  },
};
