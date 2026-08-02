import { Injectable } from '@nestjs/common';
import { CronExpression, SchedulerRegistry } from '@nestjs/schedule';
import { MikroORM } from '@mikro-orm/postgresql';

import { MikroOrmCronJobAbstract } from '@/core/cron/mikro-orm-cron-job.abstract';
import { SessionRevokeReason } from '@/modules/auth/session-ledger.port';

import { UserSessionRepository } from '../repository/user-session.repository';

/**
 * RT 만료분 원장 배치 마감 — 만료됐는데 미마감인 세션 행을 `expired`로 꺾는다.
 * Redis RT 키는 TTL로 스스로 사라지지만 DB 원장은 마감 주체가 없으면 "활성인 척" 남는다
 * (활성 세션 조회·감사 정확성). 로그아웃/강제 무효화 경로가 놓친 꼬리를 여기서 정리한다.
 *
 * 동시 실행 안전: withoutOverlapping은 프로세스 내 플래그라 다중 replica에선 겹칠 수 있으나,
 * `revokedAt IS NULL` 필터 덕에 결과는 멱등이다(중복 마감 없음 — count 로그만 분산).
 */
@Injectable()
export class SessionExpiryCron extends MikroOrmCronJobAbstract {
  constructor(
    schedulerRegistry: SchedulerRegistry,
    orm: MikroORM,
    private readonly sessions: UserSessionRepository,
  ) {
    super(schedulerRegistry, orm, CronExpression.EVERY_HOUR);
  }

  protected async handleJobWithContext(): Promise<void> {
    // 베이스가 RequestContext를 열어주므로 주입 repo의 EM은 컨텍스트 fork로 해석된다.
    const closed = await this.sessions.closeExpired(new Date(), SessionRevokeReason.EXPIRED);
    if (closed > 0) {
      this.logger.log(`expired sessions closed count=${closed}`);
    }
  }
}
