import { policyDocumentSchema, RESOURCE_PATTERN } from '@/lib/access-control';

/** 대표 문서 4종 — 스키마가 실전 문서를 그대로 통과시켜야 한다. */
const EXAMPLES = {
  ceiling: {
    // ① 천장 (팀 부착 — permission boundary) — 넓게, condition 없이
    statements: [
      {
        effect: 'allow',
        actions: ['project:read', 'project:update', 'document:*'],
        resources: ['res:project/*', 'res:document/*'],
      },
    ],
  },
  roleDefault: {
    // ② 역할 기본 (role 부착) — 자기 팀 것만
    statements: [
      {
        effect: 'allow',
        actions: ['project:read', 'document:read'],
        resources: ['res:project/*', 'res:document/*'],
        condition: { owner_team_id: '${actor.team_id}' },
      },
    ],
  },
  personalPiece: {
    // ③ 개인 부여 조각 (user 부착) — 기능 하나 단위
    statements: [
      {
        effect: 'allow',
        actions: ['document:update'],
        resources: ['res:document/*'],
        condition: { owner_team_id: '${actor.team_id}' },
      },
    ],
  },
  denyDoc: {
    // ④ deny 문서 — 핵심 리소스 7번 보호 (번호 콕집기)
    statements: [
      {
        effect: 'deny',
        actions: ['project:update'],
        resources: ['res:project/7'],
      },
    ],
  },
};

describe('policyDocumentSchema — 대표 문서', () => {
  it.each(Object.entries(EXAMPLES))('%s 통과', (_name, doc) => {
    expect(policyDocumentSchema.safeParse(doc).success).toBe(true);
  });
});

describe('policyDocumentSchema — 유효 케이스', () => {
  it('역할 공유 condition(owner_role_id + ${actor.role_id})을 허용한다', () => {
    const doc = {
      statements: [
        {
          effect: 'allow',
          actions: ['project:read'],
          resources: ['res:project/*'],
          condition: { owner_role_id: '${actor.role_id}' },
        },
      ],
    };
    expect(policyDocumentSchema.safeParse(doc).success).toBe(true);
  });

  it('condition 배열 값(OR)을 허용한다', () => {
    const doc = {
      statements: [
        {
          effect: 'allow',
          actions: ['project:read'],
          resources: ['res:project/*'],
          condition: { owner_team_id: ['1', '2'] },
        },
      ],
    };
    expect(policyDocumentSchema.safeParse(doc).success).toBe(true);
  });

  it('전체 와일드카드(actions `*` + `res:*`) — 전권(super_admin) 정책 형태를 허용한다', () => {
    const doc = { statements: [{ effect: 'allow', actions: ['*'], resources: ['res:*'] }] };
    expect(policyDocumentSchema.safeParse(doc).success).toBe(true);
  });

  it('target.team_id — 팀장 위임 판정 형태를 허용한다', () => {
    const doc = {
      statements: [
        {
          effect: 'allow',
          actions: ['user:attach_policy'],
          resources: ['res:*'],
          condition: { 'target.team_id': '${actor.team_id}' },
        },
      ],
    };
    expect(policyDocumentSchema.safeParse(doc).success).toBe(true);
  });

  it('target.user_id — 본인 한정(self) 판정 형태를 허용한다', () => {
    const doc = {
      statements: [
        {
          effect: 'allow',
          actions: ['user:read'],
          resources: ['res:user/*'],
          condition: { 'target.user_id': '${actor.user_id}' },
        },
      ],
    };
    expect(policyDocumentSchema.safeParse(doc).success).toBe(true);
  });
});

describe('policyDocumentSchema — 저장 거부 케이스', () => {
  const base = { effect: 'allow', actions: ['project:read'], resources: ['res:project/*'] };
  const withStatement = (statement: Record<string, unknown>) => ({ statements: [statement] });

  it.each([
    ['미등록 액션 코드', { ...base, actions: ['project:nope'] }],
    ['미등록 영역 와일드카드 오타', { ...base, actions: ['projec:*'] }],
    ['빈 actions', { ...base, actions: [] }],
    ['res: 접두사 없는 리소스', { ...base, resources: ['project/*'] }],
    ['번호도 *도 아닌 리소스', { ...base, resources: ['res:project'] }],
    ['0번 리소스(양의 정수만)', { ...base, resources: ['res:project/0'] }],
    ['미등록 리소스 kind', { ...base, resources: ['res:projct/*'] }],
    ['빈 resources', { ...base, resources: [] }],
    ['미지원 condition 키', { ...base, condition: { created_by: '1' } }],
    ['오타 치환 변수', { ...base, condition: { owner_team_id: '${actor.oops}' } }],
    ['effect 오타', { ...base, effect: 'allw' }],
    ['모르는 추가 필드(strict)', { ...base, priority: 1 }],
  ])('%s → 거부', (_name, statement) => {
    expect(policyDocumentSchema.safeParse(withStatement(statement)).success).toBe(false);
  });

  it('빈 statements → 거부', () => {
    expect(policyDocumentSchema.safeParse({ statements: [] }).success).toBe(false);
  });

  it('문서 레벨 추가 필드(strict) → 거부', () => {
    expect(policyDocumentSchema.safeParse({ statements: EXAMPLES.denyDoc.statements, version: 2 }).success).toBe(false);
  });
});

describe('RESOURCE_PATTERN', () => {
  it.each([
    ['res:*', true],
    ['res:project/*', true],
    ['res:project/7', true],
    ['res:project/42', true],
    ['res:project/07', false], // 선행 0 불허
    ['res:project/', false],
    ['res:Project/*', false], // 대문자 불허
    ['res:project/*/x', false],
  ])('%s → %s', (value, expected) => {
    expect(RESOURCE_PATTERN.test(value)).toBe(expected);
  });
});

describe('policyDocumentSchema — 조건 키 허용표(ACTION_CONDITION_KEYS) 관문', () => {
  it('2차 판정 없는 관리 액션에 condition을 걸면 거부한다 — 조건이 무시되고 무제한 권한이 된다', () => {
    const conditionalAdmin = {
      statements: [
        {
          effect: 'allow',
          actions: ['policy:manage'],
          resources: ['res:policy/*'],
          condition: { owner_team_id: '${actor.team_id}' },
        },
      ],
    };
    expect(policyDocumentSchema.safeParse(conditionalAdmin).success).toBe(false);
  });

  it('전체 와일드카드(`*`)로 관리 액션을 포함해도 condition은 거부된다', () => {
    const wildcard = {
      statements: [
        { effect: 'allow', actions: ['*'], resources: ['res:*'], condition: { owner_team_id: '${actor.team_id}' } },
      ],
    };
    expect(policyDocumentSchema.safeParse(wildcard).success).toBe(false);
  });

  /**
   * 영역 와일드카드 분기 — 제한 액션이 여러 영역에 흩어져 있어(team/role/policy/attachment/user)
   * 영역마다 결과가 달라진다. 대표 케이스를 고정한다.
   */
  it('영역 와일드카드 — 2차 판정 없는 영역(`policy:*`)에 조건을 걸면 거부된다', () => {
    const doc = {
      statements: [
        { effect: 'allow', actions: ['policy:*'], resources: ['res:policy/*'], condition: { owner_team_id: '1' } },
      ],
    };
    expect(policyDocumentSchema.safeParse(doc).success).toBe(false);
  });

  it('영역 와일드카드 — `user:*`는 target.* 키만 허용한다', () => {
    const allowed = {
      statements: [
        {
          effect: 'allow',
          actions: ['user:*'],
          resources: ['res:user/*'],
          condition: { 'target.team_id': '${actor.team_id}' },
        },
      ],
    };
    expect(policyDocumentSchema.safeParse(allowed).success).toBe(true);

    // owner_* 는 계정 2차 판정이 채우지 않는다 — 걸면 조건이 무시돼 무제한이 되므로 거부
    const rejected = {
      statements: [
        {
          effect: 'allow',
          actions: ['user:*'],
          resources: ['res:user/*'],
          condition: { owner_team_id: '${actor.team_id}' },
        },
      ],
    };
    expect(policyDocumentSchema.safeParse(rejected).success).toBe(false);
  });

  it('2차 판정이 있는 액션(부착 위임·계정 관리)의 조건부 부여는 허용된다', () => {
    const delegation = {
      statements: [
        {
          effect: 'allow',
          actions: ['user:attach_policy', 'user:manage'],
          resources: ['res:user/*'],
          condition: { 'target.team_id': '${actor.team_id}' },
        },
      ],
    };
    expect(policyDocumentSchema.safeParse(delegation).success).toBe(true);
  });
});
