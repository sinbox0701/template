import { HttpStatus } from '@nestjs/common';

import { HttpException } from '@/common/exceptions';

/** 코드 상수 — 예외 판별(getCode 대조)이 필요한 호출측과 팩토리가 같은 문자열을 물게 한다. */
export const AUTH_ERROR_CODES = {
  REFRESH_TOKEN_REUSED: '401_AUTH_REFRESH_TOKEN_REUSED',
} as const;

/**
 * 인증 도메인 예외 팩토리. 인라인 예외 대신 이 상수를 던진다 (CLAUDE.md #3).
 * 코드는 `<status>_<도메인>_<사유>` 컨벤션(11-api-design)을 따른다.
 */
export const AUTH_EXCEPTIONS = {
  INVALID_CREDENTIALS: () =>
    new HttpException(
      '401_AUTH_INVALID_CREDENTIALS',
      '이메일 또는 비밀번호가 올바르지 않습니다.',
      HttpStatus.UNAUTHORIZED,
    ),
  INVALID_REFRESH_TOKEN: () =>
    new HttpException(
      '401_AUTH_INVALID_REFRESH_TOKEN',
      '유효하지 않은 refresh token입니다. 다시 로그인해주세요.',
      HttpStatus.UNAUTHORIZED,
    ),
  REFRESH_TOKEN_REUSED: () =>
    new HttpException(
      AUTH_ERROR_CODES.REFRESH_TOKEN_REUSED,
      '재사용된 refresh token이 감지되어 세션을 무효화했습니다. 다시 로그인해주세요.',
      HttpStatus.UNAUTHORIZED,
    ),
  ACCOUNT_LOCKED: () =>
    new HttpException(
      '429_AUTH_ACCOUNT_LOCKED',
      '로그인 시도가 너무 많아 계정이 일시적으로 잠겼습니다. 잠시 후 다시 시도해주세요.',
      HttpStatus.TOO_MANY_REQUESTS,
    ),
  SESSION_REVOCATION_FAILED: () =>
    new HttpException(
      '503_AUTH_SESSION_REVOCATION_FAILED',
      '세션 무효화를 완료하지 못했습니다. 잠시 후 다시 시도해주세요.',
      HttpStatus.SERVICE_UNAVAILABLE,
    ),
};
