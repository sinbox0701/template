/**
 * 로그인/refresh 시 Access Token 클레임을 구성하기 위한 사용자 인증 정보.
 * (auth 모듈은 User 엔티티를 모른다 — 이 형태만 안다.)
 *
 * 판정 재료 2축(소속팀/역할)은 `PolicyActor`와 1:1 — Tier1 가드가 클레임만으로 1차 판정한다.
 * 전역 bypass 역할은 없다(관리자 전권 = 정책 부착으로 표현).
 */
export interface AuthIdentity {
  id: number;
  /** 소속팀 id — 천장(permission boundary) 축. 미배정이면 null. */
  teamId: number | null;
  /** 역할(권한군) id — 소속팀의 role. 미배정이면 null. */
  roleId: number | null;
}

/**
 * auth 모듈이 계정 도메인에 의존하지 않도록 하는 포트(DIP).
 * identity 도메인이 이 인터페이스를 구현해 `USER_CREDENTIAL_PORT` 토큰에 바인딩한다.
 */
export interface UserCredentialPort {
  /** 이메일+비밀번호 검증. 실패 시 null. (비밀번호 해싱 검증은 구현 도메인 책임) */
  validateCredentials(email: string, password: string): Promise<AuthIdentity | null>;
  /** userId로 최신 인증 정보 조회 (refresh 시 AT 클레임 재구성용). 없으면 null. */
  getIdentity(userId: number): Promise<AuthIdentity | null>;
}

export const USER_CREDENTIAL_PORT = Symbol('USER_CREDENTIAL_PORT');
