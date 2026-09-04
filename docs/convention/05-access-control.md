# 접근제어 (Statement 엔진 — 정책 부착 기반)

> **상태: 구현됨.** 엔진은 `src/lib/access-control/`, **레퍼런스 구현은 `src/modules/identity/`**
> (User / Team / Role + 정책 policy / 부착 attachment / 세션 원장)과 `src/modules/auth/`(로그인·토큰)다.
> 이 문서의 코드 예시는 전부 실제 구현을 가리킨다.

backend-template는 **AWS IAM 스타일 statement 판정**을 default-deny로 제공한다.
권한은 역할×액션 매트릭스가 아니라 **정책 문서(statement 배열)를 주체에 부착**해서 표현한다 —
"어떤 문서가 어디에 붙었는가"가 권한의 전부이고, 어떤 문장도 발동하지 않으면 거부다.
(v1 매트릭스 RBAC에서의 전환 근거는 [부록: v1 → v2](#부록-v1-매트릭스--v2-statement) 참조.)

## AI Quick Reference

- **default-deny**: 보호 라우트는 `@Requires(actionCode)` 또는 `@Public()`이 **없으면 거부**. 인증만으로 통과하지 않는다.
- **3-tier**: Tier0 인증(`AuthGuard`+blocklist) → Tier1 1차 판정(`PolicyGuard`, kind 단위 — 실물 리소스를 로드하지 않음) → Tier2 2차 판정(service에서 실물 속성으로 — `StatementResourcePolicy`/`loadAndAuthorize` 또는 provider.check 직접 호출).
- **판정 공식**: `최종 권한 = 천장(팀 부착) ∩ (역할 부착 ∪ 개인 부착)`. 각 관문에서 **deny > allow > 아무것도 없으면 거부**.
- **천장 = permission boundary**: 소속팀에 부착된 문서가 그 팀 구성원의 **활동범위 상한**이다. 부여가 아무리 넓어도 천장 밖 권한은 성립하지 않는다(no-ceiling 거부).
- **부착 3축(principal)**: `team`(천장) / `role`(역할 기본 — Red/Blue 등 권한군) / `user`(개인 부여 — 팀장 위임의 단위). 부착/회수 행위 자체도 **축별 액션**(`{team,role,user}:attach/detach_policy`)으로 판정한다 — 개인 위임 권한이 천장 부착으로 번지지 않게 코드를 분리한다.
- **전역 bypass 없음**: 관리자 전권도 정책이다 — builtin `Super Admin`(`*` × `res:*`)을 **관리 팀 소속** 주체에 부착하는 운영 관례로 표현(무소속 주체는 천장 관문에서 거부되기 때문). 구 `GlobalRole.SUPER`는 폐지됐다.
- **액션 코드**: `영역:동사`(예: `project:read`, `user:manage`) — `action.codes.ts` 레지스트리에 등록된 것만 사용 가능. **추가만 허용, rename·삭제 금지**(저장된 문서에 문자열로 박힘). **영역 = 리소스 종류**(`RESOURCE_KINDS`)라 `@Requires`가 kind를 유도한다 — 도메인 이름으로 지으면 안 된다.
- **2-pass 계약**: 같은 `check()`를 1차(가드, `res:project/*`)와 2차(service, `res:project/42` + 실물 속성)가 부른다. 조건 대조에서 `undefined` = 미로드(미결 — allow 관대/deny 보류), **`null` = 로드했는데 없음(확정 불일치)** — 2차에서 없음을 undefined로 흘리면 조건부 위임이 전면 통과하는 구멍이 된다.

## 모델 개요 (3-Tier)

| Tier            | 위치                                                     | 질문                                                        | DB               | 실패 |
| --------------- | -------------------------------------------------------- | ----------------------------------------------------------- | ---------------- | ---- |
| **0 인증**      | `AuthGuard` (`src/core/auth/`)                           | 토큰이 유효하고 강제로그아웃되지 않았나?                    | Redis(blocklist) | 401  |
| **1 판정(1차)** | `PolicyGuard` + `@Requires` (`src/lib/access-control/`)  | 이 주체의 부착 문서가 이 액션을 kind 단위로 허용하나?       | 문서 조회(캐시)  | 403  |
| **2 판정(2차)** | service에서 실물 속성으로 (`StatementResourcePolicy` 등) | 이 **특정 리소스**의 속성(소유팀 등)까지 대조해도 허용하나? | 엔티티 로드      | 403  |

가드 등록 순서(APP_GUARD): `ThrottlerGuard` → `AuthGuard`(인증) → `PolicyGuard`(1차 판정). 2차는 가드가 아니라 service 내부에서 호출한다(엔티티를 로드해야 하므로).

## 정책 문서 (statement)

정책 1개의 `document`에는 문장(statement)이 배열로 들어간다. 문장 = 규칙 하나.
읽는 법: **"condition을 만족하는 경우에, resources에 대해, actions를, effect한다."**

```jsonc
{
  "statements": [
    {
      "effect": "allow", // allow | deny — deny는 항상 allow를 이긴다
      "actions": ["project:read", "project:update"], // 등록된 액션 코드 | `영역:*` | `*`
      "resources": ["res:project/*"], // res:<종류>/<번호|*> | res:*
      "condition": { "owner_team_id": "${actor.team_id}" }, // 생략 시 무조건 발동
    },
  ],
}
```

- 저장 관문은 `PolicyService`(zod `policyDocumentSchema`) 하나 — 형식 오류·미등록 액션 코드는 400.
- **condition 키 4종(잠금)**: `owner_team_id`(리소스 소유 팀) / `owner_role_id`(소유 팀의 역할 — 엔진이 team→role 해소, 역할 공유 판정) / `target.team_id`(행위 **대상인 사람**의 소속팀 — 팀장 위임) / `target.user_id`(대상이 본인인가 — self 판정). 값 배열 = OR, 키 여럿 = AND. 치환 변수는 `${actor.user_id}`/`${actor.team_id}`/`${actor.role_id}`.
- **조건부 부여는 2차 판정이 채우는 키만** — `ACTION_CONDITION_KEYS`(action.codes.ts) 표에 없는 조합은 저장 시 400이다. 채워지지 않는 키를 걸면 조건이 영원히 미결(관대 발동)이라 "자기 팀만"으로 의도한 문서가 **무제한 권한**이 되기 때문이다.
- **공유는 리소스 컬럼이 아니라 부착된 정책이 결정** — 리소스 도메인은 `owner_team_id`(소유 사실)만 들고, "자기 팀만"/"역할 공유"는 정책 condition이 표현한다.
- 작성 관례: 천장은 넓게(condition 지양 — 좁히는 건 부여 몫), 부여는 좁게(자기 팀 한정), 개인 조각은 기능 단위로 잘게, 이름은 용도가 보이게.
- **deprecated = 일괄 회수 스위치**: 부착을 건드리지 않고 status만 꺾으면 수집에서 자동 제외된다. detach = 즉시 회수(행 보존 — 감사 이력, 재부여는 새 행).
- builtin(설치 시드) 정책은 **`builtin_key`가 불변 식별자**다 — 시더·부트스트랩은 이름이 아니라 이 키로 조회한다(이름은 사용자가 선점할 수 있어, 이름 조회는 임의 정책을 프리셋으로 오인 부착하는 구멍이 된다).

## 리소스 주소 문법

`resources[]`와 판정 요청은 같은 주소 문법을 쓴다.

```
res:{domain}:{role}:{team}:{user}:{path}
```

```jsonc
"res:project::{team_id}:*:project/*"   // 내 팀 소유 프로젝트 전부
"res:project::10:1001:project/42"      // 팀 10, 유저 1001 소유의 프로젝트 42 (실물 주소)
"res:doc:blue:::guide/7"               // 역할 blue가 직접 소유한 가이드 7 (팀·유저 축 없음)
"res:netmap::::node/9"                 // 소유 축이 전혀 없는 전역 리소스
"res:project/42"                       // 짧은 형태 — 위 전역 리소스의 설탕 문법
"res:*"                                // 전권 (정책 문서에서만 유효)
```

**왜 소유 축을 주소로 올렸나.** 이전 세대는 리소스를 `res:<종류>/<번호>` 2슬롯으로 쓰고 "누구 것인가"를
condition(`owner_team_id`)으로 판정했다. 그 구조에서는 **소유 판정이 실물 로드에 묶여** 목록 조회처럼
실물이 N개인 경로에서 정책을 쿼리 조건으로 내릴 수 없다. 소유 축이 주소 슬롯이면 판정이 문자열 대조로
끝나고 같은 패턴을 WHERE 절로 컴파일할 수 있다. condition에는 실물과 무관한 조건만 남는다.

**슬롯 값** — 리터럴 / 변수(`{role_name}`·`{team_id}`·`{role_teams}`·`{user_id}`) / `*`(축 무관심 — 축이 없는
리소스까지 커버) / 빈칸(그 축이 없는 리소스만).

**role 축만 값이 이름인 이유.** 역할은 환경을 건너 같은 뜻이라 정책이 스냅샷으로 이식된다 — id로 박으면
다른 환경의 다른 역할을 조용히 가리킨다. team·user는 환경마다 새로 생겨 이식 대상이 아니므로 id를 쓴다.

**path에는 변수도 부분 글롭도 없다.** 세그먼트는 리터럴 아니면 통짜 `*`뿐이고 자릿수는 고정이다.
`doc/*x` 같은 부분 글롭을 허용하면 패턴 포함관계 계산이 정규식 문제로 번지고, 그 순간 "이 패턴이 저 패턴을
덮는가"를 사람이 검토할 수 없게 된다. 넓게 주려면 슬롯에 `*`를 명시한다.

### 요청 주소는 타입이 다르다 (`ResourceName`)

판정 함수에 넘기는 **요청 주소**는 조립기(`formatResourceName`·`anyOfType`)를 통과한 문자열만 될 수 있다.
브랜드 타입이라 손으로 쓴 리터럴은 컴파일이 안 되고, 우회하려면 `as ResourceName` 캐스트를 명시해야 해서
grep과 리뷰에 걸린다. 손조립이 만드는 사고는 전부 **런타임에 조용히** 나기 때문이다:

| 손조립 실수      | 결과                                                           |
| ---------------- | -------------------------------------------------------------- |
| 슬롯 자릿수 누락 | 어떤 패턴과도 안 맞아 **전면 403** — 정상 리소스가 무증상 거부 |
| 실물 자리에 `*`  | 요청이 미결 토큰을 갖게 되어 **콕집기 deny를 빠져나간다**      |
| 대문자           | 매칭이 `===`라 **콕집기 deny가 조용히 죽는다**(fail-open)      |

조립기는 셋 다 던져서 막는다. 정책 문서의 `resources[]`는 변수·와일드카드를 담는 **패턴**이라 이 타입이
아니고, 저장 관문(`policyDocumentSchema`)이 따로 검증한다.

### 주소 판정도 3값이다

1차(가드)에서는 실물도, `{role_teams}` 해소에 필요한 팀 목록도 없을 수 있다. 이때 축 판정을 참·거짓으로
뭉개면 한쪽이 반드시 틀린다 — 거짓으로 뭉개면 2차라면 허용될 요청이 1차에서 미리 403이고, 참으로 뭉개면
allow가 fail-open된다. 그래서 `coversResourceName`·`overlapsResourceName`은 `match | mismatch |
indeterminate`를 돌려주고, 효과별 비대칭은 evaluator가 정한다 — condition 판정과 같은 원리다.

- **allow(overlaps)**: 미결이면 **발동**(관대) — 2차에서 확정
- **deny(covers)**: 미결이면 **보류**(보수) — 2차에서 확정

## 인증 주체 (AuthSubject) & JWT

AT 클레임에는 판정 재료 2축이 실린다 — `PolicyActor`와 1:1이라 Tier1은 **주체 조회 없이** 판정한다
(판정 문서는 소스에서 수집 — 천장·역할은 캐시, 개인 부여는 live 조회).

```typescript
// src/lib/access-control/auth-subject.type.ts
export interface AuthSubject {
  id: string | number;
  jti: string;
  teamId: number | null; // 소속팀 — 천장(permission boundary) 축
  roleId: number | null; // 역할(권한군) — 소속팀의 role
}
```

클레임 구성은 `identity/service/user-credential.adapter.ts`가, 발급은 `auth/service/token.service.ts`가
담당한다. 직위(`TeamPosition`: LEADER/MEMBER)는 **클레임이 아니다** — 조직 메타데이터일 뿐, 팀장
권한은 `target.team_id` 조건 정책을 부착해 표현한다(권한 변화 = 부착/회수, 재로그인 불필요).

## Tier 1 — 1차 판정 (`@Requires` + `PolicyGuard`)

```typescript
// 실제 예: src/modules/identity/controller/user.controller.ts
@Requires('user:manage') // 액션 코드 하나 — 1차 판정 kind는 영역(user)에서 나온다
@Post()
create(@CurrentUser() actor: AuthSubject, @Body() body: CreateUserRequest) { ... }
```

- 가드는 `check(actor, action, res:<kind>/*)`로 판정한다. 실물이 없으므로 조건부 문장은
  **관대 발동**(allow) / **보류**(deny의 콕집기·조건부)로 처리된다 — 최종 차단은 2차가 한다.
- 판정 재료 공급: `DbPolicyDocumentSource`(유효 문서 수집 = attached + policy active)
  → `CachedPolicyDocumentSource`(천장·역할만 캐시 — 버전 카운터(Redis) + TTL 60s, 개인 부여는 항상 live)
  → `StatementAccessPolicyProvider`. `IdentityModule`(@Global)이 `ACCESS_POLICY_PROVIDER`로 바인딩한다.
- 캐시 무효화: 정책 수정·폐기·삭제 / 부착·회수 시 버전 INCR — 전 인스턴스가 다음 조회에서
  재로드(pull, 유실 없음). pub/sub(push)를 쓰지 않는 이유: 구독 단절 중 이벤트가 유실되면 stale이
  영구화된다. Redis 장애 시 버전 소스는 **직전 성공 버전을 유지**한다 — 0을 돌려주면 캐시가 전면
  무력화되어 장애가 DB로 전파된다(놓친 무효화는 TTL 상한이 흡수).

## Tier 2 — 2차 판정 (실물 속성 확정 대조)

**소유 개념이 있는 리소스**는 도메인이 `StatementResourcePolicy<TEntity>`를 상속해 kind·소유팀 추출을
정의하고, service가 `loadAndAuthorize`로 로드+인가를 묶는다:

```typescript
// 도메인 예시 (프로젝트 도메인이 구현)
class ProjectResourcePolicy extends StatementResourcePolicy<Project> {
  readonly resourceKind = 'project';
  ownerTeamIdOf(project: Project) {
    return project.ownerTeamId;
  } // non-null 계약 — 소유 없는 엔티티는 대상 아님
  idOf(project: Project) {
    return project.id;
  }
}

// service
const project = await loadAndAuthorize(
  (id) => this.getProjectOrThrow(id),
  this.policy,
  actor,
  'project:read',
  id,
  { maskNotFound: () => PROJECT_EXCEPTIONS.NOT_FOUND() }, // 403↔404 구분 제거(enumeration 오라클 차단)
);
```

- 2차는 실물 속성(`ownerTeamId` + 엔진이 해소한 `ownerRoleId`)으로 조건을 확정 대조한다.
- **행위 대상이 사람**인 액션(계정 CRUD·권한 부착·세션 관리)은 `target: { teamId, userId }`를 넘긴다 —
  대상 속성이 없으면(소멸 등) **`null`로 확정 표기**(`?? null`). 레퍼런스:
  `identity/service/user.service.ts`(`authorizeOnTarget`), `identity/service/policy-attachment.service.ts`(팀장 위임 판정).
- **404 마스킹 결정**: 순차 정수 PK이고 **존재 자체가 민감**한 리소스는 인가 실패를 404로 마스킹한다
  (`loadAndAuthorize`의 `maskNotFound`, 또는 서비스가 직접 NOT_FOUND를 던진다 — `getUser` 레퍼런스).
  ⚠️ **로더가 미존재에 던지는 것과 동일한 예외 팩토리**를 써야 한다 — 다른 코드를 넘기면 에러 코드로
  존재 여부가 새어 마스킹이 무의미해진다. 존재가 민감하지 않으면 403이 진단에 낫다.

## 목록(list) 스코프

목록은 행마다 판정하지 않는다 — `ListTeamScopeResolver.resolve(actor, action, kind, scopeAxis)`가
"볼 수 있는 팀 범위"(`none | all−excluded | teams`)를 계산해 repository WHERE로 주입한다.
스코프 대수는 `(부여 allow − 부여 deny) ∩ (천장 allow − 천장 deny)`.

**`scopeAxis`는 무엇의 팀인지를 고른다 — 목록마다 반드시 판단할 것**:

| 축               | 쓰는 곳                                    | 목록 축이 되는 조건 키            |
| ---------------- | ------------------------------------------ | --------------------------------- |
| `owner` (기본값) | 프로젝트·문서 등 **소유자가 있는** 리소스  | `owner_team_id` / `owner_role_id` |
| `target`         | 계정 목록 등 **대상이 사람 자신**인 리소스 | `target.team_id`                  |

계정형 목록에 기본값(`owner`)을 그대로 쓰면 `target.team_id` 조건이 스코프로 환산되지 않아
조건부 위임(팀장이 자기 팀원만)을 받은 주체에게 **전 계정이 노출**된다. 레퍼런스:
`identity/service/user.service.ts`의 `getUserList`.

한계(엔진이 명문화): 팀 축으로 표현할 수 없는 문장은 목록 계산에서 제외된다 —
번호 콕집기(`res:project/7`) allow는 목록에서 안 보이고(보수 — 덜 보여주는 쪽), 콕집기 deny는
단건(2차)이 막는다. `target.user_id`(본인 한정) 조건도 팀 축이 아니라 목록에 기여하지 않는다.
그런 부여는 목록에 반영되지 않는다는 점을 부여 설계 때 감안한다.

## 관리자 전권 (구 SUPER의 대체)

전역 bypass 코드는 없다. 설치 시드의 builtin `Super Admin` 정책(`*` × `res:*`)을
**관리 팀 소속 주체**의 천장·부여에 부착하는 운영 관례로 표현한다 —
무소속 주체는 천장 관문(no-ceiling)에서 거부되므로 관리자도 반드시 팀에 속한다.
부착은 부트스트랩 시더 소관이다(시드 마이그레이션은 정책 문서만 넣는다 — `granted_by`가
사용자 참조라 설치 시점에 만들 수 없다).

## 세션 계층과의 관계

- **정책 변경은 세션을 건드리지 않는다** — 부여 문서는 클레임이 아니라 매 요청 수집되므로,
  detach(개인 즉시 — live 조회) / deprecated(일괄) / 캐시 무효화(천장·역할 — 버전 INCR) 3경로가
  전부 재로그인 없이 반영된다.
- **클레임 재료(teamId/roleId)가 바뀌거나 계정이 로그인 불가가 되면** `SESSION_REVOCATION_PORT`
  (`revokeAllSessions` = epoch+1 + RT family 폐기 + 원장 마감)를 저장 성공 후 호출한다 —
  레퍼런스: `user.service.ts`의 `deleteUser`.
- 세션 원장(user_sessions)·기기별 강제 로그아웃은 감사 축이다 — 판정은 Redis(blocklist·epoch·RT store),
  원장은 "누가 언제 어디서"의 영구 기록. 포트 계약은 `auth/session-ledger.port.ts` 참조.

## 스타터 엔진 vs 도메인 구현

| 스타터(lib) 제공                                                              | 도메인 구현                                                      |
| ----------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| evaluate(2관문)·matchers(covers/overlaps/조건 3값)·zod 스키마·액션 레지스트리 | 도메인 액션 코드 등록(append-only)                               |
| `PolicyGuard`/`@Requires`/`AuthSubject`/`ACCESS_POLICY_PROVIDER` 계약         | (identity가 기본 바인딩 제공 — 커스텀 도메인은 재바인딩 가능)    |
| `StatementResourcePolicy`/`loadAndAuthorize`/`ListTeamScopeResolver`          | 리소스별 policy(kind·소유팀 추출), 목록 스코프의 repository 반영 |
| `CachedPolicyDocumentSource`/버전 카운터 계약/`InMemoryPolicyDocumentSource`  | identity: DB source·Redis 버전 스토어·부착/회수·정책 CRUD·시드   |

## 새 엔드포인트 체크리스트

1. 액션 코드가 레지스트리에 있는가? 없으면 **추가**(rename 금지 — 동결 스냅샷 테스트도 갱신).
2. `@Requires(actionCode)` 선언 — 인자는 액션 하나뿐이다. 1차 판정 kind는 **액션 영역에서 유도**된다
   (`user:manage` → `res:user/*`). 그래서 **액션은 도메인이 아니라 대상 기준으로 이름 짓는다** —
   `identity:manage_user`(✗) / `user:manage`(✓). 영역이 `RESOURCE_KINDS`에 없으면 `pnpm typecheck`가 실패한다.
3. `:id` 라우트면 service에서 2차(`loadAndAuthorize`/`StatementResourcePolicy.authorize`, 대상이
   사람이면 provider.check + `target` 속성).
4. 목록이면 `ListTeamScopeResolver` 스코프를 repository WHERE에 반영(scopeAxis 판단 포함).
5. 행위 대상이 사람이면 `target.teamId ?? null` / `target.userId ?? null` — **undefined로 흘리지 말 것**.
6. 팀 소유 리소스면 `owner_team_id` FK 하나만 둔다 — `share_scope` 류 공유 컬럼 금지("누구까지
   보이는가"는 부착된 정책의 condition이 표현한다).

## 보안 주의사항 (필수 — 도메인 구현 시)

1. **JWT claim 발급자 계약(가장 중요)** — 판정 재료 2축(`teamId`/`roleId`)은 판정 그 자체다.
   발급자(`user-credential.adapter.ts`)는 이 값을 **반드시 서버 측 DB 상태에서만** 채운다.
   클라이언트 입력을 토큰/엔티티에 복사하면 즉시 권한 상승이다.
2. **`:id` 라우트에 2차 판정 없으면 cross-team IDOR** — Tier1은 kind 단위라 인스턴스를 구분하지
   못한다. 안전망: ① `/scaffold`가 `:id` 라우트에 2차 판정 스텁을 생성, ② convention-reviewer가
   누락을 리뷰에서 잡는다. **도메인 e2e에 "타팀 리소스 접근 → 403(또는 404 마스킹)" 케이스를 반드시
   포함한다** — 이 케이스가 없으면 2차 판정을 빠뜨려도 아무도 모른다.
3. **조건부 부여는 2차 판정이 있는 액션에만** — 조건을 걸어도 1차(kind 단위)는 미결→관대 발동으로
   통과하므로, 백스톱이 없으면 "자기 팀만"이 사실상 무제한 권한이 된다. 현재 2차 판정이 있는 액션은
   **계정 CRUD(`user:read/manage` — 대상 계정 속성 대조)**, **부착 축(`{team,role,user}:attach/detach_policy`)**,
   세션 API다. 소유 개념이 없는 관리 리소스(`team:*`/`role:*`/`policy:*`/`attachment:*` 관리 계열)는
   2차 판정이 없으므로 **저장 관문(zod)이 condition 조합을 400으로 거부**한다(`ACTION_CONDITION_KEYS`) —
   운영 규율이 아니라 코드가 막는다. 새 관리 액션을 추가하면 2차 판정 유무를 판단해 이 표도 갱신할 것.
4. **조건 대조의 `null` 계약** — "없음"(미배정·소멸·해소 실패)을 undefined(미결)로 넘기면 관대
   발동으로 뚫린다. 엔진(`StatementResourcePolicy`의 team→role 해소)과 레퍼런스 서비스는 전부
   `?? null`로 확정한다 — 도메인이 속성을 직접 넘길 때도 동일하게.
5. **시크릿 하드닝** — `JWT_SECRET`·`REFRESH_TOKEN_SECRET`·`SESSION_SECRET`은 prod/stage에서
   약한값/기본값/AT=RT 동일이 부팅 거부된다(`env.schema.ts`). HS256 대칭키라 인가 모델 전체가
   시크릿 무결성에 달려 있다.
6. **blocklist는 기본 fail-open** — Redis 장애 시 강제 로그아웃이 무력화된다. AT TTL을 짧게(15분)
   유지한다. 즉시 무효화가 critical하면 `REDIS_REQUIRED=true` + `AUTH_BLOCKLIST_FAIL_CLOSED=true`.
7. **권한 회수는 3경로가 전부 즉시다**: detach(개인 — live 조회) / deprecated(일괄) / 캐시
   무효화(천장·역할 — 버전 INCR). **세션 무효화가 필요한 것은 클레임 재료 변경뿐**(위 "세션 계층" 참조).
8. **`jti` 필수 / 가드는 HTTP 전용 / 레이트리밋** — 발급자는 모든 토큰에 `jti`를 넣는다(`AuthGuard`가
   부재를 거부). `AuthGuard`/`PolicyGuard`는 non-http에서 통과한다 — WebSocket/microservice 도입 시
   전용 가드를 붙인다. `ThrottlerGuard` 전역(60s/100req) + 인증 라우트 `@Throttle`(login 5/분).
9. **시드 문서는 검산 테스트로 고정** — `tests/unit/identity/seed.spec.ts`가 zod + SQL 리터럴 불변식 +
   **천장∩부여 evaluate 검산**으로 "천장 커버리지 밖이라 항상 죽는 데드 시드"를 차단한다. 새 시드
   문서는 반드시 이 검산에 추가.

## 부록: v1 매트릭스 → v2 statement

| 축        | v1 (매트릭스 RBAC)                                       | v2 (statement 엔진)                                                     |
| --------- | -------------------------------------------------------- | ----------------------------------------------------------------------- |
| 권한 표현 | 코드에 하드코딩된 역할×액션 매트릭스                     | **정책이 데이터** — statement 문서(zod 관문) + DB 부착                  |
| 판정기    | 동기 `can()`(JWT claim만) + `ResourcePolicy` 베이스 분산 | 순수 함수 `evaluate` 집중, 도메인 책임은 kind 명명+소유 추출 2개로 축소 |
| 전권      | `GlobalRole.SUPER` 전역 bypass                           | 폐지 — 전권도 정책 문서(`super_admin`)                                  |
| 인스턴스  | `ResourcePolicy.canRead/...` 도메인 코드                 | 같은 evaluate를 2차에서 실물 속성으로 호출(2-pass 계약)                 |
| 목록      | service가 직접 팀 스코프 하드코딩                        | 정책을 집합 대수로 컴파일해 WHERE 주입(`ListTeamScopeResolver`)         |
| 위임      | 불가(코드 수정 필요)                                     | 부착 API — 팀장이 `target.team_id` 조건 문서를 자기 팀원에게 부착       |

전환 이유: 권한 변경(위임·회수·확장)이 배포 없이 데이터로 가능해야 하고, "조건부 문서가 무제한
권한이 되는" 류의 오용을 저장 관문과 타입 시스템이 막아야 하기 때문. 판정을 DB/Redis 무의존
순수 함수로 격리해 유닛 스펙으로 완전 검증한다.
