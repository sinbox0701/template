import { Migration } from '@mikro-orm/migrations';

/**
 * statement 정책 엔진 도입 — 정책(policies)·부착(policy_attachments)·세션 원장(user_sessions)
 * 스키마 + builtin 정책 시드. 매트릭스 RBAC의 전역 bypass 컬럼(users.global_roles)은 폐지한다
 * (관리자 전권도 정책 문서 — super_admin — 로 표현).
 *
 * 모든 DDL은 **idempotent**다(IF NOT EXISTS / pg_constraint 가드) — dev auto-sync로 만들어진
 * DB에 적용하는 경로에서도 안전해야 하기 때문. 참조: docs/convention/09-deployment.md
 * partial index는 전부 엔티티의 `@Index({ expression })` 선언과 동일하다(migration-only 객체 없음).
 *
 * ⚠️ dev auto-sync(`schema:update`)·테스트(`schema.update` + truncate) 경로에는 이 시드가 없다 —
 * 시드 의존 코드는 테스트 픽스처를 직접 만들 것.
 *
 * 시드에 **포함하지 않는 것**(부트스트랩 시더 소관): 부착(policy_attachments) 전부, 관리 팀/역할,
 * 관리 계정. `granted_by`가 사용자 참조라 설치 시점엔 만들 수 없고, 최초 관리자 자격증명 공급
 * 경로가 배포 방식에 종속되기 때문이다.
 *
 * 시드 상수를 export하는 이유: 단위 테스트(tests/unit/identity/seed.spec.ts)가 문서 전건을
 * policyDocumentSchema(zod)로 검증하고, 천장∩부여 검산(evaluate)으로 데드 정책을 차단한다.
 */

/**
 * builtin 정책 — `builtinKey`가 **불변 식별자**다. 시드·시더는 이름이 아니라 이 키로 조회한다:
 * 이름은 사용자가 선점할 수 있어(활성 unique가 1건만 보장), 이름으로 찾으면 사용자가 만든
 * 임의 정책을 프리셋으로 오인해 부착할 수 있다. 사용자 정책은 builtin_key가 null이라 안 걸린다.
 */
export const SEED_BUILTIN_POLICIES = [
  {
    // 천장용 기본 문서 — 넓게, condition 없이. ⚠️ 천장 관문(∩) 특성상 부여 문서가 쓰는 액션·리소스를
    // 전부 커버해야 한다(커버리지 밖 부여는 no-ceiling으로 죽는다) — 아래 3종의 어휘를 포함.
    builtinKey: 'default_permission_boundary',
    name: 'Default Permission Boundary',
    document: {
      statements: [
        {
          effect: 'allow',
          actions: [
            'project:read',
            'project:update',
            'document:*',
            'user:read',
            'user:manage',
            'user:attach_policy',
            'user:detach_policy',
          ],
          resources: ['res:project/*', 'res:document/*', 'res:user/*'],
        },
      ],
    },
  },
  {
    // 역할 기본(관리 성향 — 예: 운영 역할에 부착) — 자기 팀 리소스 관리 + 자기 팀원 한정 계정 관리·부착 위임
    builtinKey: 'team_manager_default',
    name: 'Team Manager Default',
    document: {
      statements: [
        {
          effect: 'allow',
          actions: ['project:read', 'project:update', 'document:read', 'document:update'],
          resources: ['res:project/*', 'res:document/*'],
          condition: { owner_team_id: '${actor.team_id}' },
        },
        {
          effect: 'allow',
          actions: ['user:read', 'user:manage', 'user:attach_policy', 'user:detach_policy'],
          resources: ['res:user/*'],
          condition: { 'target.team_id': '${actor.team_id}' },
        },
      ],
    },
  },
  {
    // 역할 기본(읽기 성향) — 자기 팀 것만 조회
    builtinKey: 'team_member_default',
    name: 'Team Member Default',
    document: {
      statements: [
        {
          effect: 'allow',
          actions: ['project:read', 'document:read'],
          resources: ['res:project/*', 'res:document/*'],
          condition: { owner_team_id: '${actor.team_id}' },
        },
      ],
    },
  },
  {
    // 개인 부여 조각 예시 — 기능 하나 단위로 잘게(팀장이 골라 붙이는 단위). 본인 계정 조회.
    builtinKey: 'self_profile_read',
    name: 'Self Profile Read',
    document: {
      statements: [
        {
          effect: 'allow',
          actions: ['user:read'],
          resources: ['res:user/*'],
          condition: { 'target.user_id': '${actor.user_id}' },
        },
      ],
    },
  },
] as const;

/**
 * 전권(Super Admin) builtin 정책 — 구 `GlobalRole.SUPER` bypass의 대체.
 *
 * statement 엔진에는 전역 bypass가 없다. 관리자 전권은 **"관리 팀 소속 + 이 정책 부착"**
 * 운영 관례로 표현한다(무소속 주체는 천장 관문에서 거부되므로 관리 팀 천장에도, 관리
 * 역할/개인 부여에도 이 정책을 부착한다). 부착은 부트스트랩 시더 소관.
 */
export const SUPER_ADMIN_POLICY = {
  builtinKey: 'super_admin',
  name: 'Super Admin',
  document: { statements: [{ effect: 'allow', actions: ['*'], resources: ['res:*'] }] },
} as const;

export class Migration20260802000000_statement_engine extends Migration {
  override up(): void | Promise<void> {
    this.createSchema();
    this.dropGlobalRoles();
    this.seed();
  }

  private createSchema(): void {
    // policies (statement 문서 저장 단위 — VersionedEntity라 version 컬럼 포함)
    this.addSql(`create table if not exists "policies" (
      "id" serial primary key,
      "deleted_at" timestamptz null,
      "created_at" timestamptz not null default now(),
      "updated_at" timestamptz not null default now(),
      "version" int not null default 1,
      "name" varchar(100) not null,
      "document" jsonb not null,
      "is_builtin" boolean not null,
      "builtin_key" varchar(50) null,
      "status" text not null default 'active'
    );`);
    this.addSql(
      `create unique index if not exists "policies_name_active_uq" on "policies" ("name") where "deleted_at" is null;`,
    );
    this.addSql(
      `create unique index if not exists "policies_builtin_key_active_uq" on "policies" ("builtin_key") where "deleted_at" is null;`,
    );
    this.addConstraint('policies', 'policies_status_check', `check ("status" in ('active', 'deprecated'))`);

    // policy_attachments (부여의 유일한 쓰기 지점 — 회수는 detached 꺾기, 재부여는 새 행)
    this.addSql(`create table if not exists "policy_attachments" (
      "id" serial primary key,
      "deleted_at" timestamptz null,
      "created_at" timestamptz not null default now(),
      "updated_at" timestamptz not null default now(),
      "version" int not null default 1,
      "policy_id" int not null,
      "principal_type" text not null,
      "principal_id" int not null,
      "granted_by" int not null,
      "status" text not null default 'attached',
      "detached_by" int null,
      "detached_at" timestamptz null
    );`);
    this.addSql(
      `create index if not exists "policy_attachments_policy_id_index" on "policy_attachments" ("policy_id");`,
    );
    this.addSql(
      `create index if not exists "policy_attachments_principal_active_idx" on "policy_attachments" ("principal_type", "principal_id") where "status" = 'attached' and "deleted_at" is null;`,
    );
    this.addSql(
      `create unique index if not exists "policy_attachments_active_attach_uq" on "policy_attachments" ("policy_id", "principal_type", "principal_id") where "status" = 'attached' and "deleted_at" is null;`,
    );
    this.addConstraint(
      'policy_attachments',
      'policy_attachments_principal_type_check',
      `check ("principal_type" in ('team', 'role', 'user'))`,
    );
    this.addConstraint(
      'policy_attachments',
      'policy_attachments_status_check',
      `check ("status" in ('attached', 'detached'))`,
    );
    this.addConstraint(
      'policy_attachments',
      'policy_attachments_policy_id_foreign',
      `foreign key ("policy_id") references "policies" ("id") on delete restrict`,
    );

    // user_sessions (세션 원장 — 판정은 Redis, 원장은 감사. RT는 sha256 해시만 저장)
    this.addSql(`create table if not exists "user_sessions" (
      "id" serial primary key,
      "deleted_at" timestamptz null,
      "created_at" timestamptz not null default now(),
      "updated_at" timestamptz not null default now(),
      "version" int not null default 1,
      "user_id" int not null,
      "family_id" varchar(100) not null,
      "token_hash" varchar(255) not null,
      "access_jti" varchar(36) null,
      "device_info" varchar(100) not null,
      "ip" inet not null,
      "issued_at" timestamptz not null,
      "last_used_at" timestamptz not null,
      "expires_at" timestamptz not null,
      "revoked_at" timestamptz null,
      "revoke_reason" varchar(50) null,
      "user_agent" varchar(500) not null
    );`);
    this.addSql(`create index if not exists "user_sessions_user_id_index" on "user_sessions" ("user_id");`);
    this.addSql(`create index if not exists "user_sessions_token_hash_index" on "user_sessions" ("token_hash");`);
    this.addSql(
      `create index if not exists "user_sessions_user_id_active_idx" on "user_sessions" ("user_id") where "revoked_at" is null;`,
    );
    this.addSql(
      `create unique index if not exists "user_sessions_family_id_active_uq" on "user_sessions" ("family_id") where "deleted_at" is null;`,
    );
    this.addConstraint(
      'user_sessions',
      'user_sessions_user_id_foreign',
      `foreign key ("user_id") references "users" ("id") on delete restrict`,
    );
  }

  /** 전역 bypass 폐지 — SUPER 컬럼 제거(체크 제약은 컬럼과 함께 소멸하지만 명시적으로 먼저 정리). */
  private dropGlobalRoles(): void {
    this.addSql(`alter table "users" drop constraint if exists "users_global_roles_check";`);
    this.addSql(`alter table "users" drop column if exists "global_roles";`);
  }

  /**
   * `ADD CONSTRAINT`에는 `IF NOT EXISTS`가 없다 — 09-deployment의 idempotent 요구를 지키려면
   * 카탈로그를 직접 확인해야 한다(dev auto-sync로 만들어진 DB에 적용하는 경로).
   */
  private addConstraint(table: string, name: string, definition: string): void {
    this.addSql(`do $$ begin
      if not exists (select 1 from pg_constraint where conname = '${name}' and conrelid = to_regclass('"${table}"')) then
        alter table "${table}" add constraint "${name}" ${definition};
      end if;
    end $$;`);
  }

  /**
   * idempotent 시드 — `builtin_key` 활성 partial unique를 conflict target으로 하는
   * ON CONFLICT DO NOTHING. 재실행·동시 실행 모두 원자적으로 건너뛴다.
   */
  private seed(): void {
    for (const policy of [...SEED_BUILTIN_POLICIES, SUPER_ADMIN_POLICY]) {
      // 문서는 dollar-quoting으로 감싼다 — 값에 작은따옴표가 들어와도 SQL이 깨지지 않는다.
      // ($policyseed$ 문자열 부재는 seed.spec이 고정한다.)
      const document = JSON.stringify(policy.document);
      this.addSql(`insert into "policies" ("name", "document", "is_builtin", "builtin_key", "status")
        values ('${policy.name}', $policyseed$${document}$policyseed$::jsonb, true, '${policy.builtinKey}', 'active')
        on conflict ("builtin_key") where "deleted_at" is null do nothing;`);
    }
  }

  /**
   * 롤백 — 신규 테이블 폐기 + global_roles 복원(빈 배열). 운영은 roll-forward 정책이므로
   * 이 경로는 로컬 초기화(`migration:fresh`)용이다.
   */
  override down(): void | Promise<void> {
    this.addSql(`drop table if exists "user_sessions" cascade;`);
    this.addSql(`drop table if exists "policy_attachments" cascade;`);
    this.addSql(`drop table if exists "policies" cascade;`);
    this.addSql(`alter table "users" add column if not exists "global_roles" text[] not null default '{}';`);
  }
}
