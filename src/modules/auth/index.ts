/**
 * auth 모듈 public 배럴 — 타 모듈은 이 파일로만 접근한다 (dep-cruiser `no-cross-module-deep-import`).
 *
 * 여기에 줄을 추가하는 것은 "이 심볼을 외부에 공개한다"는 의사표명이므로 리뷰 대상이다.
 * `export *` 금지(eslint) — 공개면은 named export로만 늘린다.
 *
 * 포트(`*.port.ts`)는 배럴에 넣지 않는다: 상호 참조 모듈(auth↔identity)이 배럴을 통해
 * 포트를 가져가면 index 순환이 생겨 데코레이터 평가 시점에 토큰이 undefined가 된다.
 * 포트 파일은 파일명 자체가 "공개 계약" 선언이며 deep import가 허용된다(규칙 예외).
 */
export { AuthModule } from './auth.module';
