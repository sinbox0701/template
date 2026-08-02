import { Global, Module } from '@nestjs/common';
import { MikroOrmModule } from '@mikro-orm/nestjs';

import {
  ACCESS_POLICY_PROVIDER,
  CachedPolicyDocumentSource,
  ListTeamScopeResolver,
  StatementAccessPolicyProvider,
} from '@/lib/access-control';
import { AuthModule } from '@/modules/auth/auth.module';
import { SESSION_LEDGER_PORT } from '@/modules/auth/session-ledger.port';
import { USER_CREDENTIAL_PORT } from '@/modules/auth/user-credential.port';

import { DbPolicyDocumentSource } from './access/db-policy-document.source';
import { DbTeamRoleSource } from './access/db-team-role.source';
import { PolicyCacheVersionStore } from './access/policy-cache-version.store';
import { PolicyController } from './controller/policy.controller';
import { PolicyAttachmentController } from './controller/policy-attachment.controller';
import { RoleController } from './controller/role.controller';
import { TeamController } from './controller/team.controller';
import { UserController } from './controller/user.controller';
import { UserSessionController } from './controller/user-session.controller';
import { SessionExpiryCron } from './cron/session-expiry.cron';
import { Policy } from './entity/policy.entity';
import { PolicyAttachment } from './entity/policy-attachment.entity';
import { Role } from './entity/role.entity';
import { Team } from './entity/team.entity';
import { User } from './entity/user.entity';
import { UserSession } from './entity/user-session.entity';
import { UserCreatedHandler } from './handler/user-created.handler';
import { POLICY_CACHE_INVALIDATOR, TEAM_ROLE_SOURCE } from './identity.tokens';
import { TeamRosterReadModel } from './read-model/team-roster.read-model';
import { PolicyRepository } from './repository/policy.repository';
import { PolicyAttachmentRepository } from './repository/policy-attachment.repository';
import { RoleRepository } from './repository/role.repository';
import { TeamRepository } from './repository/team.repository';
import { UserRepository } from './repository/user.repository';
import { UserSessionRepository } from './repository/user-session.repository';
import { PolicyService } from './service/policy.service';
import { PolicyAttachmentService } from './service/policy-attachment.service';
import { RoleService } from './service/role.service';
import { SessionLedgerAdapter } from './service/session-ledger.adapter';
import { TeamService } from './service/team.service';
import { UserService } from './service/user.service';
import { UserCredentialAdapter } from './service/user-credential.adapter';
import { UserSessionService } from './service/user-session.service';

/**
 * Identity 모듈 — User / Team / Role + 정책(Policy/Attachment) + 세션 원장(UserSession)의
 * 단일 bounded context. 세 축은 FK·논리 참조로 묶여 있어 한 모듈에 둔다.
 *
 * **인가·인증의 기반 시설 모듈** — 판정 provider(`ACCESS_POLICY_PROVIDER`)와 credential·원장
 * 포트를 전역(@Global)으로 export한다: PolicyGuard는 APP_GUARD(합성 루트 등록)이고 auth는 별도
 * 모듈이라, import 그래프 없이도 토큰이 해석되어야 한다.
 *
 * AuthModule import: `SESSION_REVOCATION_PORT` 공급 — 계정 상태 변경(삭제 등) 시 동기 무효화.
 * (역방향 auth→identity import는 없다 — auth는 포트 토큰을 전역에서 주입받는다.)
 */
@Global()
@Module({
  imports: [AuthModule, MikroOrmModule.forFeature([User, UserSession, Team, Role, Policy, PolicyAttachment])],
  controllers: [
    UserController,
    UserSessionController,
    RoleController,
    TeamController,
    PolicyController,
    PolicyAttachmentController,
  ],
  providers: [
    UserRepository,
    RoleRepository,
    TeamRepository,
    UserSessionRepository,
    PolicyRepository,
    PolicyAttachmentRepository,
    UserService,
    RoleService,
    TeamService,
    UserSessionService,
    PolicyService,
    PolicyAttachmentService,
    // 복잡 조회(Kysely ReadModel) + 비동기 후속처리(이벤트 핸들러) 레퍼런스.
    TeamRosterReadModel,
    UserCreatedHandler,
    // 판정 재료 공급 — DB source + Redis 버전 카운터(무효화 채널).
    DbPolicyDocumentSource,
    DbTeamRoleSource,
    PolicyCacheVersionStore,
    { provide: POLICY_CACHE_INVALIDATOR, useExisting: PolicyCacheVersionStore },
    // 판정 소스(캐시) — 천장·역할은 버전 스탬프 캐시(TTL 60s 상한), 개인 부여는 항상 live.
    // 단건 판정과 목록 스코프가 **같은 인스턴스**를 공유해야 캐시 적중과 일관성 창이 하나로 유지된다.
    {
      provide: CachedPolicyDocumentSource,
      useFactory: (source: DbPolicyDocumentSource, versions: PolicyCacheVersionStore) =>
        new CachedPolicyDocumentSource(source, versions, { ttlMs: 60_000 }),
      inject: [DbPolicyDocumentSource, PolicyCacheVersionStore],
    },
    // statement 판정 provider (단건 — Tier1 가드·2차 서비스가 같은 check를 부른다).
    {
      provide: StatementAccessPolicyProvider,
      useFactory: (source: CachedPolicyDocumentSource) => new StatementAccessPolicyProvider(source),
      inject: [CachedPolicyDocumentSource],
    },
    // 목록 스코프 계산기 — 도메인이 목록 WHERE에 주입한다(05 목록 스코프).
    {
      provide: ListTeamScopeResolver,
      useFactory: (source: CachedPolicyDocumentSource, teamRoles: DbTeamRoleSource) =>
        new ListTeamScopeResolver(source, teamRoles),
      inject: [CachedPolicyDocumentSource, DbTeamRoleSource],
    },
    // Tier1 가드(APP_GUARD)의 판정 계약 — statement 엔진이 유일 구현이다(매트릭스 provider 폐지).
    { provide: ACCESS_POLICY_PROVIDER, useExisting: StatementAccessPolicyProvider },
    // 도메인 2차 판정(StatementResourcePolicy) 구성 재료 — provider와 짝으로 export한다.
    { provide: TEAM_ROLE_SOURCE, useExisting: DbTeamRoleSource },
    // auth의 credential 포트 — identity 도메인이 구현한다.
    UserCredentialAdapter,
    { provide: USER_CREDENTIAL_PORT, useExisting: UserCredentialAdapter },
    // auth의 세션 원장 포트 — identity 도메인이 user_sessions 원장에 기록한다.
    SessionLedgerAdapter,
    { provide: SESSION_LEDGER_PORT, useExisting: SessionLedgerAdapter },
    SessionExpiryCron, // RT 만료분 원장 배치 마감 (매시)
  ],
  exports: [ACCESS_POLICY_PROVIDER, TEAM_ROLE_SOURCE, USER_CREDENTIAL_PORT, SESSION_LEDGER_PORT],
})
export class IdentityModule {}
