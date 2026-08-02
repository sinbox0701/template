import { HttpStatus } from '@nestjs/common';

import { HttpException } from '@/common/exceptions';

/** 세션 원장 예외 팩토리. 코드는 `<status>_<도메인>_<사유>` 컨벤션(11-api-design). */
export const SESSION_EXCEPTIONS = {
  NOT_FOUND: () => new HttpException('404_SESSION_NOT_FOUND', '세션을 찾을 수 없습니다.', HttpStatus.NOT_FOUND),
  ALREADY_REVOKED: () =>
    new HttpException('409_SESSION_ALREADY_REVOKED', '이미 무효화된 세션입니다.', HttpStatus.CONFLICT),
  ACCESS_DENIED: () =>
    new HttpException('403_SESSION_ACCESS_DENIED', '해당 계정의 세션을 관리할 권한이 없습니다.', HttpStatus.FORBIDDEN),
} as const;
