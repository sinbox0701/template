import { HttpStatus } from '@nestjs/common';

import { HttpException } from '@/common/exceptions';

/** 정책 도메인 예외 팩토리. 코드는 `<status>_<도메인>_<사유>` 컨벤션(11-api-design). */
export const POLICY_EXCEPTIONS = {
  NOT_FOUND: () => new HttpException('404_POLICY_NOT_FOUND', '정책을 찾을 수 없습니다.', HttpStatus.NOT_FOUND),
  NAME_DUPLICATED: () =>
    new HttpException('409_POLICY_NAME_DUPLICATED', '이미 사용 중인 정책 이름입니다.', HttpStatus.CONFLICT),
  BUILTIN_IMMUTABLE: () =>
    new HttpException(
      '409_POLICY_BUILTIN_IMMUTABLE',
      '기본 제공(builtin) 정책은 수정·폐기할 수 없습니다.',
      HttpStatus.CONFLICT,
    ),
  INVALID_DOCUMENT: () =>
    new HttpException('400_POLICY_INVALID_DOCUMENT', '정책 문서가 유효하지 않습니다.', HttpStatus.BAD_REQUEST),
  HAS_ATTACHMENTS: () =>
    new HttpException(
      '409_POLICY_HAS_ATTACHMENTS',
      '부착 이력이 있는 정책은 삭제할 수 없습니다. 폐기(deprecate)로 회수하세요.',
      HttpStatus.CONFLICT,
    ),
  ALREADY_DEPRECATED: () =>
    new HttpException('409_POLICY_ALREADY_DEPRECATED', '이미 폐기된 정책입니다.', HttpStatus.CONFLICT),
};
