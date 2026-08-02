import { SchedulerRegistry } from '@nestjs/schedule';
import { MikroORM } from '@mikro-orm/postgresql';

import { SessionRevokeReason } from '@/modules/auth/session-ledger.port';
import { SessionExpiryCron } from '@/modules/identity/cron/session-expiry.cron';
import { UserSessionRepository } from '@/modules/identity/repository/user-session.repository';

/** 크론 단위 — 스케줄 셸이 repo에 위임하는 배선만 고정한다(마감 규칙 자체는 통합 스펙 소관). */
describe('SessionExpiryCron', () => {
  function build(closed: number) {
    const sessions = { closeExpired: jest.fn().mockResolvedValue(closed) };
    const cron = new SessionExpiryCron(
      { addCronJob: jest.fn() } as unknown as SchedulerRegistry,
      {} as MikroORM,
      sessions as unknown as UserSessionRepository,
    );
    // 베이스(CronJobAbstract)의 logger는 onApplicationBootstrap에서 초기화된다 — 단위에선 직접 주입.
    Object.assign(cron, { logger: { log: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() } });
    return { cron, sessions };
  }

  it('만료 마감을 repo에 expired 사유로 위임한다', async () => {
    const { cron, sessions } = build(3);

    await (cron as unknown as { handleJobWithContext(): Promise<void> }).handleJobWithContext();

    expect(sessions.closeExpired).toHaveBeenCalledWith(expect.any(Date), SessionRevokeReason.EXPIRED);
  });

  it('마감 0건이어도 조용히 완료한다', async () => {
    const { cron } = build(0);
    await expect(
      (cron as unknown as { handleJobWithContext(): Promise<void> }).handleJobWithContext(),
    ).resolves.toBeUndefined();
  });
});
