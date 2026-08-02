import { Inject, Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';

import { PasswordUtil } from '@/common/utils/password.util';
import { FrameworkLogger } from '@/core/logger/framework-logger';
import { ActionCode, ListTeamScopeResolver, PolicyActor, StatementAccessPolicyProvider } from '@/lib/access-control';
import { SESSION_REVOCATION_PORT, SessionRevocationPort } from '@/modules/auth/session-revocation.port';

import { CreateUserRequest } from '../dto/create-user.dto';
import { GetUserListRequest, UserData } from '../dto/get-user.dto';
import { UpdateUserRequest } from '../dto/update-user.dto';
import { User } from '../entity/user.entity';
import { IdentityEvent } from '../event/identity-event.constant';
import { UserCreatedEvent } from '../event/user-created.event';
import { TEAM_EXCEPTIONS } from '../exception/team.exception';
import { USER_EXCEPTIONS } from '../exception/user.exception';
import { TeamRepository } from '../repository/team.repository';
import { UserRepository } from '../repository/user.repository';

/**
 * 사용자 유스케이스 — Tier1(`user:read`/`user:manage`)은 컨트롤러 @Requires + PolicyGuard가
 * kind 단위로 이미 통과시킨 상태다.
 *
 * **2차 판정**: `:id` 라우트는 대상 계정의 실물 속성(`target.team_id`/`target.user_id`)으로
 * 확정 대조한다. Tier1은 kind 단위라 조건부 위임(팀장이 자기 팀원만) 문서가 관대 발동으로
 * 통과하기 때문 — 이 백스톱이 없으면 팀원 관리 권한이 전 계정 관리 권한이 된다(2-pass 계약).
 *
 * 세션 무효화 배선: 계정이 로그인 불가 상태가 되면(삭제) `revokeAllSessions`(epoch+1 + RT 폐기 +
 * 원장 마감)를 **저장 성공 후** 호출한다 — 삭제된 계정의 옛 AT/RT가 계속 통과하는 창을 닫는다.
 * (정책 부착/회수는 세션 무효화가 필요 없다 — 부여 문서는 클레임이 아니라 매 요청 조회된다.)
 */
@Injectable()
export class UserService {
  private readonly logger = new FrameworkLogger(UserService.name);

  constructor(
    private readonly userRepo: UserRepository,
    private readonly teamRepo: TeamRepository,
    private readonly provider: StatementAccessPolicyProvider,
    private readonly listScope: ListTeamScopeResolver,
    @Inject(SESSION_REVOCATION_PORT) private readonly sessionRevocation: SessionRevocationPort,
    private readonly eventEmitter: EventEmitter2,
  ) {}

  async createUser(actor: PolicyActor, dto: CreateUserRequest): Promise<UserData> {
    // **목적지 판정** — 생성될 계정의 소속팀 기준으로 2차 대조한다. kind 게이트(Tier1)만 믿으면
    // "자기 팀만" 조건부 위임을 받은 주체가 임의 팀에 계정을 만들 수 있다(관대 발동).
    // 대상 사람이 아직 없으므로 target.user_id는 null(확정 불일치 — self 조건 문서는 발동 불가).
    const result = await this.provider.check(actor, 'user:manage', 'res:user/*', {
      target: { teamId: dto.teamId, userId: null },
    });
    if (!result.allowed) {
      this.logger.warn(`createUser denied actor=${actor.userId} destTeam=${dto.teamId} reason=${result.reason}`);
      throw USER_EXCEPTIONS.ACCESS_DENIED();
    }

    const existing = await this.userRepo.findByEmail(dto.email);
    if (existing) {
      throw USER_EXCEPTIONS.EMAIL_DUPLICATED();
    }
    const team = await this.teamRepo.findById(dto.teamId);
    if (!team) {
      throw TEAM_EXCEPTIONS.NOT_FOUND();
    }
    const passwordHash = await PasswordUtil.hash(dto.password);
    const user = User.create({ email: dto.email, passwordHash, name: dto.name, team, position: dto.position });
    await this.userRepo.save(user);
    this.logger.log(`createUser id=${user.id} email=${user.email} teamId=${dto.teamId} by=${String(actor.userId)}`);
    // 핵심 write 완료 후 발행. 후속 작업(알림 등)은 핸들러로 분리(비동기 연결).
    // @Transactional 내부였다면 커밋 이후에 emit해야 한다. 참조: docs/convention/02-module-rules.md
    this.eventEmitter.emit(IdentityEvent.USER_CREATED, new UserCreatedEvent(user.id, user.email, user.team.id));
    return this.toData(user);
  }

  /**
   * 없으면 예외(getBy 시맨틱). 2차 판정 거부는 404로 마스킹한다 — 미존재(NOT_FOUND)와 동일
   * 응답이라 "존재하지만 권한 없음"이 새지 않는다(ID가 auto-increment라 enumeration 오라클 차단).
   */
  async getUser(actor: PolicyActor, id: number): Promise<UserData> {
    const user = await this.authorizeOnTarget(actor, 'user:read', id, { maskNotFound: true });
    return this.toData(user);
  }

  /**
   * 계정 목록 — **인가 스코프를 WHERE로 주입한다**. 목록은 행마다 2차 판정을 하지 않으므로,
   * 조건부 위임(자기 팀원만)을 받은 주체가 전 계정을 보는 구멍을 여기서 막는다.
   * 계정은 대상이 사람 자신이라 스코프 축이 `target`이다(리소스 소유 축이 아니다).
   */
  async getUserList(actor: PolicyActor, query: GetUserListRequest): Promise<{ list: UserData[]; count: number }> {
    const scope = await this.listScope.resolve(actor, 'user:read', 'user', 'target');
    if (scope.type === 'none') return { list: [], count: 0 };

    const { list, count } = await this.userRepo.searchPage(
      query,
      scope.type === 'teams'
        ? { teamIds: toTeamIds(scope.teamIds) }
        : scope.excludedTeamIds.length > 0
          ? { excludedTeamIds: toTeamIds(scope.excludedTeamIds) }
          : undefined,
    );
    return { list: list.map((u) => this.toData(u)), count };
  }

  async updateUser(actor: PolicyActor, id: number, dto: UpdateUserRequest): Promise<UserData> {
    const user = await this.authorizeOnTarget(actor, 'user:manage', id);
    if (dto.name !== undefined) user.updateProfile(dto.name);
    // 직위(position)는 조직 메타데이터 — 권한 변화는 정책 부착/회수로만 일어난다(클레임 아님 →
    // 세션 무효화 불필요). 권한 위임을 바꾸려면 policy-attachments API를 쓴다.
    if (dto.position !== undefined) {
      user.changePosition(dto.position);
    }
    await this.userRepo.save(user);
    this.logger.log(`updateUser id=${id} by=${String(actor.userId)}`);
    return this.toData(user);
  }

  async deleteUser(actor: PolicyActor, id: number): Promise<void> {
    const user = await this.authorizeOnTarget(actor, 'user:manage', id);
    // soft delete. 전역 softDelete 필터(default:true)가 이후 조회에서 제외한다.
    await this.userRepo.cascadeSoftDeleteAndFlush(user);
    await this.revokeSessionsSafely(id); // 삭제된 계정의 활성 세션 즉시 회수(저장 성공 후)
    this.logger.log(`deleteUser id=${id} by=${String(actor.userId)}`);
  }

  /**
   * 저장(커밋) 성공 후의 세션 무효화 — 포트는 던지지 않는 계약이지만 방어적으로 감싼다.
   * 여기서 실패하면 상태는 바뀌었는데 세션이 살아있는 창이 남고, 동일 요청 재시도는 404(삭제됨)라
   * 재무효화되지 않는다 — 이 error 로그가 유일한 복구 신호다(재처리 경로는 트랜잭셔널 아웃박스
   * 도입 시점에 재검토).
   */
  private async revokeSessionsSafely(userId: number): Promise<void> {
    try {
      await this.sessionRevocation.revokeAllSessions(userId);
    } catch (error) {
      this.logger.error(
        `session revocation failed userId=${userId} — 기존 세션이 유효하게 남습니다`,
        error instanceof Error ? error.stack : String(error),
      );
    }
  }

  /**
   * 2차 판정 — 대상 계정의 실물 속성(`target.team_id`/`target.user_id`)으로 확정 대조한다.
   * `maskNotFound`면 거부를 NOT_FOUND로 마스킹한다(read 경로 — enumeration 오라클 차단).
   */
  private async authorizeOnTarget(
    actor: PolicyActor,
    action: ActionCode,
    id: number,
    options?: { maskNotFound?: boolean },
  ): Promise<User> {
    const user = await this.getUserOrThrow(id);
    const result = await this.provider.check(actor, action, `res:user/${id}`, {
      target: { teamId: user.team.id, userId: user.id },
    });
    if (!result.allowed) {
      this.logger.warn(
        `user access denied actor=${actor.userId} action=${action} target=user/${id} reason=${result.reason}`,
      );
      throw options?.maskNotFound ? USER_EXCEPTIONS.NOT_FOUND() : USER_EXCEPTIONS.ACCESS_DENIED();
    }
    return user;
  }

  private async getUserOrThrow(id: number): Promise<User> {
    const user = await this.userRepo.findById(id);
    if (!user) {
      throw USER_EXCEPTIONS.NOT_FOUND();
    }
    return user;
  }

  private toData(user: User): UserData {
    // team은 Ref<Team> — ref.id만 사용(미populate에서도 안전). 다른 team 필드가 필요하면 populate할 것.
    return { id: user.id, email: user.email, name: user.name, teamId: user.team.id, position: user.position };
  }
}

/**
 * 스코프 값 → team id 배열. 정책 문서의 조건 값은 스키마상 **문자열**이라(치환 결과만 number)
 * 그대로 넘기면 int 컬럼 비교가 pg 암묵 캐스팅에 의존하고, 비수치 오타는 22P02(500)로 샌다.
 */
function toTeamIds(values: ReadonlyArray<number | string>): number[] {
  return values.map((value) => Number(value)).filter((value) => Number.isInteger(value));
}
