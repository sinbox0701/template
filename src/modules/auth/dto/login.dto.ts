import { IsEmail, IsString, MinLength } from 'class-validator';

import { AuthIdentity } from '../user-credential.port';

export class LoginRequest {
  /** 로그인 이메일 @example "user@example.com" */
  @IsEmail()
  email!: string;

  /** 비밀번호 */
  @IsString()
  @MinLength(8)
  password!: string;
}

/** 로그인 성공 응답. 토큰은 httpOnly 쿠키로 내려가고, 본문은 인증 주체 요약만 담는다. */
export class LoginResponse {
  /** 사용자 ID */
  id!: number;
  /** 소속팀 ID (미배정이면 없음) */
  teamId?: number;
  /** 역할(권한군) ID (미배정이면 없음) */
  roleId?: number;

  /** AuthIdentity → 응답 매핑(컨트롤러가 도메인 구조를 직접 재조립하지 않도록 DTO가 책임진다). */
  static from(identity: AuthIdentity): LoginResponse {
    return {
      id: identity.id,
      // DTO는 `| null` 대신 optional — 미배정(null)은 필드 생략으로 표현한다(orval 호환).
      teamId: identity.teamId ?? undefined,
      roleId: identity.roleId ?? undefined,
    };
  }
}
