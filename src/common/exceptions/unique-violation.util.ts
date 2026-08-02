import { OptimisticLockError, UniqueConstraintViolationException } from '@mikro-orm/core';

import { HttpException } from './http.exception';

/**
 * 쓰기 표준 헬퍼 — check-then-write의 레이스 최종 방어.
 *
 * 서비스는 중복을 먼저 조회로 검사하지만(친절한 409), 동시 요청은 그 틈을 지나
 * DB unique(partial index 포함) 위반으로 죽는다. 이 헬퍼로 쓰기를 감싸면 위반이
 * 500이 아니라 의도한 도메인 409로 내려간다.
 *
 * ```typescript
 * await mapUniqueViolation(() => this.repo.save(entity), USER_EXCEPTIONS.EMAIL_DUPLICATED);
 * ```
 */
export async function mapUniqueViolation<T>(work: () => Promise<T>, onConflict: () => HttpException): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof UniqueConstraintViolationException) throw onConflict();
    throw error;
  }
}

/**
 * 낙관적 잠금 충돌(version 불일치)을 409로 바꾼다 — 동시 상태전이(회수·마감 등)의 정상적인 경합이라
 * 500이 아니라 "다시 시도하세요"가 맞다. `mapUniqueViolation`과 같은 계약.
 *
 * @example
 * await mapOptimisticLock(() => this.repo.save(attachment), ATTACHMENT_EXCEPTIONS.ALREADY_DETACHED);
 */
export async function mapOptimisticLock<T>(work: () => Promise<T>, onConflict: () => HttpException): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof OptimisticLockError) throw onConflict();
    throw error;
  }
}
