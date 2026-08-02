import { evaluate, EvaluationInput, PolicyActor, PolicyStatement } from '@/lib/access-control';

/**
 * 시나리오 검산 — 2관문(천장 ∩ (역할 부여 ∪ 개인 부여)) + 2-pass 계약의 정본 케이스.
 * 세팅: BLUE 역할(권한군) 소속 A팀의 멤버가 프로젝트 리소스에 요청한다.
 */
const TEAM_A = 10;
const TEAM_B = 20;
const BLUE = 1;

const member: PolicyActor = { userId: 1001, teamId: TEAM_A, roleId: BLUE };

/** P-1 "기본 활동범위" — 천장(팀 부착). 넓게, condition 없이. */
const P1_CEILING: PolicyStatement = {
  effect: 'allow',
  actions: ['project:read', 'project:update', 'document:*'],
  resources: ['res:project/*', 'res:document/*'],
};

/** P-3 "멤버 기본" — 역할 부여. 자기 팀 것만 read. */
const P3_MEMBER: PolicyStatement = {
  effect: 'allow',
  actions: ['project:read'],
  resources: ['res:project/*'],
  condition: { owner_team_id: '${actor.team_id}' },
};

/** P-11 — 팀장이 멤버 개인에게 부착해준 조각. 자기 팀 것만 update. */
const P11_PERSONAL: PolicyStatement = {
  effect: 'allow',
  actions: ['project:update'],
  resources: ['res:project/*'],
  condition: { owner_team_id: '${actor.team_id}' },
};

/** 역할 공유 정책 — 같은 역할(권한군)이면 read 허용 (검산 케이스 5에서만 부착). */
const P_ROLE_SHARE: PolicyStatement = {
  effect: 'allow',
  actions: ['project:read'],
  resources: ['res:project/*'],
  condition: { owner_role_id: '${actor.role_id}' },
};

/** 잘못 부여된 조각 — 천장 밖 액션 (검산 케이스 6). */
const P_MISATTACHED: PolicyStatement = {
  effect: 'allow',
  actions: ['policy:manage'],
  resources: ['res:policy/*'],
};

/** 2차 판정 입력 헬퍼 — 실물 속성이 채워진 상태. */
function secondPass(partial: Partial<EvaluationInput> & Pick<EvaluationInput, 'action' | 'resource'>): EvaluationInput {
  return {
    ceiling: [P1_CEILING],
    grants: [P3_MEMBER],
    context: { actor: member },
    ...partial,
  };
}

describe('evaluate — 시나리오 검산 6케이스 (테이블 드리븐)', () => {
  const projectOfTeamA = { ownerTeamId: TEAM_A, ownerRoleId: BLUE };
  const projectOfTeamB = { ownerTeamId: TEAM_B, ownerRoleId: BLUE }; // B팀도 같은 BLUE 역할

  it.each<[string, EvaluationInput, boolean, string]>([
    [
      '① A팀 프로젝트 read → 허용 (천장 P-1 + 부여 P-3, 자기 팀 조건 충족)',
      secondPass({
        action: 'project:read',
        resource: 'res:project/42',
        context: { actor: member, resource: projectOfTeamA },
      }),
      true,
      'granted',
    ],
    [
      '② A팀 프로젝트 update, P-11 부착 전 → 거부 (발동한 allow 0건 — 기본 거부)',
      secondPass({
        action: 'project:update',
        resource: 'res:project/42',
        context: { actor: member, resource: projectOfTeamA },
      }),
      false,
      'no-grant',
    ],
    [
      '③ A팀 프로젝트 update, P-11 부착 후 → 허용 (천장 P-1 + 개인 P-11)',
      secondPass({
        action: 'project:update',
        resource: 'res:project/42',
        grants: [P3_MEMBER, P11_PERSONAL],
        context: { actor: member, resource: projectOfTeamA },
      }),
      true,
      'granted',
    ],
    [
      '④ B팀 프로젝트 update → 거부 (P-11 condition 탈락: 소유팀 B ≠ 내 팀 A — 팀 경계)',
      secondPass({
        action: 'project:update',
        resource: 'res:project/77',
        grants: [P3_MEMBER, P11_PERSONAL],
        context: { actor: member, resource: projectOfTeamB },
      }),
      false,
      'no-grant',
    ],
    [
      '⑤ B팀 프로젝트 read, 역할 공유 정책 부착 시 → 허용 (B팀도 같은 BLUE — owner_role_id 일치)',
      secondPass({
        action: 'project:read',
        resource: 'res:project/77',
        grants: [P3_MEMBER, P_ROLE_SHARE],
        context: { actor: member, resource: projectOfTeamB },
      }),
      true,
      'granted',
    ],
    [
      '⑥ policy:manage, 조각이 잘못 부여됐어도 → 거부 (천장 관문 — 기본 천장에 policy allow 없음)',
      secondPass({
        action: 'policy:manage',
        resource: 'res:policy/1',
        grants: [P3_MEMBER, P_MISATTACHED],
        context: { actor: member },
      }),
      false,
      'no-ceiling',
    ],
  ])('%s', (_name, input, allowed, reason) => {
    expect(evaluate(input)).toEqual({ allowed, reason });
  });

  it('⑤ 대조: 역할 공유 정책이 없으면 B팀 프로젝트 read는 거부 (자기 팀만)', () => {
    const input = secondPass({
      action: 'project:read',
      resource: 'res:project/77',
      context: { actor: member, resource: projectOfTeamB },
    });
    expect(evaluate(input)).toEqual({ allowed: false, reason: 'no-grant' });
  });
});

describe('evaluate — 2-pass 계약', () => {
  it('1차 미결 condition → 통과(관대), 2차 확정 → 거부', () => {
    // 1차: 실물 미로드(종류 단위 요청 + resource 속성 없음) — P-3의 조건부 allow가 미결로 발동
    const firstPass = secondPass({ action: 'project:read', resource: 'res:project/*', context: { actor: member } });
    expect(evaluate(firstPass).allowed).toBe(true);

    // 2차: 같은 요청이 실물(B팀 프로젝트)로 확정 — condition mismatch로 거부
    const confirmed = secondPass({
      action: 'project:read',
      resource: 'res:project/77',
      context: { actor: member, resource: { ownerTeamId: TEAM_B } },
    });
    expect(evaluate(confirmed)).toEqual({ allowed: false, reason: 'no-grant' });
  });

  it('번호 콕집기 deny — 1차 보류(과잉 거부 금지), 2차에서 해당 번호만 확정 거부', () => {
    const deny7: PolicyStatement = { effect: 'deny', actions: ['project:update'], resources: ['res:project/7'] };
    const grants = [P11_PERSONAL, deny7];

    // 1차: 종류 단위 요청 — 콕집기 deny는 부분 겹침이라 보류 → 통과 (42번 요청일 수도 있으므로)
    const firstPass = secondPass({
      action: 'project:update',
      resource: 'res:project/*',
      grants,
      context: { actor: member },
    });
    expect(evaluate(firstPass).allowed).toBe(true);

    // 2차: 7번 — deny 확정
    const seven = secondPass({
      action: 'project:update',
      resource: 'res:project/7',
      grants,
      context: { actor: member, resource: { ownerTeamId: TEAM_A } },
    });
    expect(evaluate(seven)).toEqual({ allowed: false, reason: 'grant-denied' });

    // 2차: 42번 — deny 무발동, 정상 허용
    const fortyTwo = secondPass({
      action: 'project:update',
      resource: 'res:project/42',
      grants,
      context: { actor: member, resource: { ownerTeamId: TEAM_A } },
    });
    expect(evaluate(fortyTwo).allowed).toBe(true);
  });

  it('조건부 deny — 1차 미결이면 보류, 2차 match면 발동', () => {
    const denyOwnTeam: PolicyStatement = {
      effect: 'deny',
      actions: ['project:update'],
      resources: ['res:project/*'],
      condition: { owner_team_id: '${actor.team_id}' },
    };
    const grants = [P11_PERSONAL, denyOwnTeam];

    const firstPass = secondPass({
      action: 'project:update',
      resource: 'res:project/*',
      grants,
      context: { actor: member },
    });
    expect(evaluate(firstPass).allowed).toBe(true); // 미결 deny 보류

    const confirmed = secondPass({
      action: 'project:update',
      resource: 'res:project/42',
      grants,
      context: { actor: member, resource: { ownerTeamId: TEAM_A } },
    });
    expect(evaluate(confirmed)).toEqual({ allowed: false, reason: 'grant-denied' });
  });
});

describe('evaluate — 관문 규칙', () => {
  it('deny 최우선 — 부여에 allow 100장이 있어도 deny 한 장이면 거부', () => {
    const deny: PolicyStatement = { effect: 'deny', actions: ['project:read'], resources: ['res:project/*'] };
    const input = secondPass({
      action: 'project:read',
      resource: 'res:project/42',
      grants: [P3_MEMBER, P3_MEMBER, deny],
      context: { actor: member, resource: { ownerTeamId: TEAM_A } },
    });
    expect(evaluate(input)).toEqual({ allowed: false, reason: 'grant-denied' });
  });

  it('천장 deny — 팀 전체 강제 (핵심 리소스 보호 패턴)', () => {
    const ceilingDeny: PolicyStatement = { effect: 'deny', actions: ['project:update'], resources: ['res:project/7'] };
    const input = secondPass({
      action: 'project:update',
      resource: 'res:project/7',
      ceiling: [P1_CEILING, ceilingDeny],
      grants: [P11_PERSONAL],
      context: { actor: member, resource: { ownerTeamId: TEAM_A } },
    });
    expect(evaluate(input)).toEqual({ allowed: false, reason: 'ceiling-denied' });
  });

  it('전권 정책(actions:["*"] + res:*) — 구 SUPER bypass의 statement 표현', () => {
    const superPolicy: PolicyStatement = { effect: 'allow', actions: ['*'], resources: ['res:*'] };
    const input: EvaluationInput = {
      action: 'policy:manage',
      resource: 'res:policy/1',
      ceiling: [superPolicy],
      grants: [superPolicy],
      context: { actor: member },
    };
    expect(evaluate(input).allowed).toBe(true);
  });

  it('빈 문서 묶음 — default deny (부여 관문에서 거부)', () => {
    const input: EvaluationInput = {
      action: 'project:read',
      resource: 'res:project/42',
      ceiling: [],
      grants: [],
      context: { actor: member, resource: { ownerTeamId: TEAM_A } },
    };
    expect(evaluate(input)).toEqual({ allowed: false, reason: 'no-grant' });
  });

  it('부여는 있는데 천장이 비어 있으면 — 팀 활동범위 밖 (no-ceiling)', () => {
    const input = secondPass({
      action: 'project:read',
      resource: 'res:project/42',
      ceiling: [],
      context: { actor: member, resource: { ownerTeamId: TEAM_A } },
    });
    expect(evaluate(input)).toEqual({ allowed: false, reason: 'no-ceiling' });
  });
});
