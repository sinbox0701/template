import { HttpStatus } from '@nestjs/common';

import { HttpException } from '@/common/exceptions';

/** 정책 부착 도메인 예외 팩토리. 코드는 `<status>_<도메인>_<사유>` 컨벤션(11-api-design). */
export const ATTACHMENT_EXCEPTIONS = {
  NOT_FOUND: () => new HttpException('404_ATTACHMENT_NOT_FOUND', '부착을 찾을 수 없습니다.', HttpStatus.NOT_FOUND),
  PRINCIPAL_NOT_FOUND: () =>
    new HttpException('404_ATTACHMENT_PRINCIPAL_NOT_FOUND', '부착 대상을 찾을 수 없습니다.', HttpStatus.NOT_FOUND),
  POLICY_NOT_ACTIVE: () =>
    new HttpException('409_ATTACHMENT_POLICY_NOT_ACTIVE', '폐기된 정책은 부착할 수 없습니다.', HttpStatus.CONFLICT),
  ALREADY_ATTACHED: () =>
    new HttpException('409_ATTACHMENT_ALREADY_ATTACHED', '이미 부착된 정책입니다.', HttpStatus.CONFLICT),
  ALREADY_DETACHED: () =>
    new HttpException('409_ATTACHMENT_ALREADY_DETACHED', '이미 회수된 부착입니다.', HttpStatus.CONFLICT),
  DELEGATION_DENIED: () =>
    new HttpException(
      '403_ATTACHMENT_DELEGATION_DENIED',
      '해당 대상에게 권한을 부여/회수할 수 없습니다.',
      HttpStatus.FORBIDDEN,
    ),
};
