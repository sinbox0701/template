import { SetMetadata } from '@nestjs/common';

import { ActionCode } from './action.codes';

export const REQUIRES_KEY = 'access:requires';

export interface RequiresMetadata {
  /** 요구 액션 코드 (`영역:동사` — action.codes 레지스트리). */
  action: ActionCode;
}

/**
 * Tier1 선언 — 이 라우트에 필요한 액션 코드를 명시한다. default-deny이므로 보호 라우트는
 * 이 데코레이터(또는 `@Public()`)가 **반드시** 있어야 한다.
 *
 * 가드는 `check(actor, action, res:<kind>/*)`로 1차(kind 단위) 판정하는데, **kind는 액션 코드의
 * 영역에서 그대로 나온다** — "액션 영역 = 리소스 종류"라는 레지스트리 불변식
 * (`action.codes.ts`의 `ActionAreaIsResourceKind` 타입 단언)이 이를 보장하므로 인자가 하나로 끝난다.
 * 인스턴스 단위 판정(소유 조건 등)은 service의 2차(`StatementResourcePolicy`/`loadAndAuthorize`)가 본다.
 *
 * @example
 *   @Requires('project:read')        // → res:project/*
 *   @Requires('user:manage')         // → res:user/*
 *   @Requires('user:attach_policy')  // → res:user/*  (부착 대상이 곧 영역)
 */
export const Requires = (action: ActionCode) => SetMetadata<string, RequiresMetadata>(REQUIRES_KEY, { action });
