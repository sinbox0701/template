import { evaluate, PolicyActor, policyDocumentSchema, PolicyStatement } from '@/lib/access-control';

import {
  SEED_BUILTIN_POLICIES,
  SUPER_ADMIN_POLICY,
} from '../../../migrations/Migration20260802000000_statement_engine';

/**
 * 시드 데이터 고정 테스트 — 마이그레이션이 넣는 문서가 엔진과 어긋나면 여기서 죽는다.
 * (마이그레이션은 raw SQL이라 자체 검증이 없다.)
 * 1) zod: 형식·미등록 액션 코드 차단
 * 2) SQL 리터럴 불변식: name 작은따옴표·문서 dollar-quote 파손 차단
 * 3) evaluate 검산: 천장 ∩ 부여 — 천장 커버리지 밖이라 항상 거부되는 "데드 시드" 차단
 */
describe('identity 설치 시드', () => {
  const findDocument = (name: string): readonly PolicyStatement[] => {
    const found = SEED_BUILTIN_POLICIES.find((policy) => policy.name === name);
    if (!found) throw new Error(`시드에 없는 정책: ${name}`);
    return policyDocumentSchema.parse(found.document).statements;
  };

  it('builtin 정책 문서는 전건 policyDocumentSchema를 통과한다', () => {
    for (const policy of SEED_BUILTIN_POLICIES) {
      expect(() => policyDocumentSchema.parse(policy.document)).not.toThrow();
    }
  });

  it('SQL 리터럴 불변식 — 이름은 유일·작은따옴표 없음, 문서는 dollar-quote 태그 미포함', () => {
    const names = SEED_BUILTIN_POLICIES.map((policy) => policy.name);
    expect(new Set(names).size).toBe(names.length);
    for (const policy of SEED_BUILTIN_POLICIES) {
      expect(policy.name).not.toContain("'");
      expect(JSON.stringify(policy.document)).not.toContain('$policyseed$');
    }
  });

  it('Super Admin 전권 정책 — zod 통과 + 관리 팀 천장·부여 조합으로 모든 액션 허용 검산', () => {
    const statements = policyDocumentSchema.parse(SUPER_ADMIN_POLICY.document).statements;
    expect(SUPER_ADMIN_POLICY.name).not.toContain("'");
    expect(JSON.stringify(SUPER_ADMIN_POLICY.document)).not.toContain('$policyseed$');

    // 관례: 관리 팀 천장 + 부여 양쪽에 부착 — 임의 액션이 실제로 허용되는지 검산
    const admin: PolicyActor = { userId: 1, teamId: 1, roleId: 1 };
    const result = evaluate({
      action: 'team:manage',
      resource: 'res:team/*',
      ceiling: statements,
      grants: statements,
      context: { actor: admin },
    });
    expect(result).toMatchObject({ allowed: true, reason: 'granted' });
  });

  it('천장 ∩ 부여 검산 — 부여 문서의 액션이 천장 커버리지 안에 있어 실제로 허용된다', () => {
    const ceiling = findDocument('Default Permission Boundary');
    const actor: PolicyActor = { userId: 1001, teamId: 10, roleId: 5 };
    const check = (grants: readonly PolicyStatement[], action: string, resource: string) =>
      evaluate({ action, resource, ceiling, grants, context: { actor } });

    // 팀장 위임(`user:attach/detach_policy`)·개인 조각(user:read)이 천장 밖이면 no-ceiling으로
    // 죽는다 — 데드 시드 회귀 방지.
    expect(check(findDocument('Team Manager Default'), 'user:attach_policy', 'res:user/*').allowed).toBe(true);
    expect(check(findDocument('Team Manager Default'), 'project:update', 'res:project/*').allowed).toBe(true);
    expect(check(findDocument('Team Member Default'), 'project:read', 'res:project/*').allowed).toBe(true);
    expect(check(findDocument('Self Profile Read'), 'user:read', 'res:user/*').allowed).toBe(true);

    // 천장 관문 자체도 살아 있는지 — 커버리지 밖 액션은 부여가 있어도 거부
    const outOfCeiling: PolicyStatement[] = [{ effect: 'allow', actions: ['policy:manage'], resources: ['res:*'] }];
    const denied = check(outOfCeiling, 'policy:manage', 'res:policy/*');
    expect(denied.allowed).toBe(false);
    expect(denied.reason).toBe('no-ceiling');
  });
});

describe('builtin 식별자', () => {
  const all = [...SEED_BUILTIN_POLICIES, SUPER_ADMIN_POLICY];

  it('모든 builtin 정책이 builtinKey를 가지며 전역 유일하다', () => {
    const keys = all.map((policy) => policy.builtinKey);
    expect(keys.every(Boolean)).toBe(true);
    expect(new Set(keys).size).toBe(keys.length);
  });

  /**
   * 키는 저장된 행의 자연키다 — 바꾸면 시드가 기존 행을 못 찾아 **중복 삽입**하고(ON CONFLICT
   * 미스), 부트스트랩이 어느 쪽을 집을지 알 수 없게 된다. 액션 코드와 같은 append-only 규칙.
   */
  it('키 목록이 동결돼 있다 (추가는 자유, rename·삭제 금지)', () => {
    const frozen = [
      'default_permission_boundary',
      'team_manager_default',
      'team_member_default',
      'self_profile_read',
      'super_admin',
    ];
    const keys = all.map((policy) => policy.builtinKey);
    for (const key of frozen) expect(keys).toContain(key);
  });

  it('키는 SQL 리터럴로 박히므로 따옴표를 포함하지 않는다', () => {
    for (const policy of all) expect(policy.builtinKey).toMatch(/^[a-z][a-z0-9_]*$/);
  });
});
