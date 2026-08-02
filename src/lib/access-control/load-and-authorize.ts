import { ForbiddenException } from '@/common/exceptions';

import { PolicyActor } from './policy-actor.type';

/** `loadAndAuthorize`가 받는 정책의 최소 계약 — `StatementResourcePolicy` 등이 구조적으로 만족한다. */
export interface AuthorizingPolicy<TEntity, TActor> {
  authorize(actor: TActor, action: string, resource: TEntity): void | Promise<void>;
}

/**
 * 로드 + Tier2 인가를 한 번에 묶는다. 인스턴스 라우트(`:id`)에서 "엔티티만 로드하고 authorize를
 * 빠뜨리는" 실수(= cross-team IDOR)를 막기 위한 안전 경로다. authorize 실패 시 ForbiddenException.
 *
 * `options.maskNotFound`를 주면 인가 실패(Forbidden)를 그 팩토리가 만든 예외로 바꿔 던진다.
 * 존재가 민감하고 ID가 추측 가능한 리소스에서 "존재하지만 권한 없음(403)"과 "미존재(404)"를 같은
 * 응답으로 만들어 enumeration 오라클을 없앤다. **리소스 미존재 시 loader가 던지는 예외와 동일한
 * 팩토리를 넘겨야** 두 경로가 구분 불가능해진다.
 *
 * @example
 *   const project = await loadAndAuthorize(
 *     (id) => this.getProjectOrThrow(id), this.policy, actor, 'project:read', id,
 *     { maskNotFound: () => PROJECT_EXCEPTIONS.NOT_FOUND() },
 *   );
 */
export async function loadAndAuthorize<TEntity, TActor = PolicyActor>(
  loader: (id: number) => Promise<TEntity>,
  policy: AuthorizingPolicy<TEntity, TActor>,
  actor: TActor,
  action: string,
  id: number,
  options?: { maskNotFound?: () => Error },
): Promise<TEntity> {
  const entity = await loader(id);
  try {
    await policy.authorize(actor, action, entity);
  } catch (e) {
    if (options?.maskNotFound && e instanceof ForbiddenException) {
      throw options.maskNotFound();
    }
    throw e;
  }
  return entity;
}
