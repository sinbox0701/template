/**
 * 프로젝트 로컬 ESLint 플러그인
 *
 * CLAUDE.md·docs/convention 의 DO/DON'T 중 **문법으로 판정 가능한 것**만 룰로 내린다.
 * 기존 룰로 표현되는 것은 여기 넣지 않는다 — `no-restricted-syntax`/`no-restricted-imports` 로
 * 되는 건 eslint.config.mjs 에서 처리한다.
 */
import filenameClassMatch from './filename-class-match.mjs';

export default {
  meta: { name: 'local', version: '1.0.0' },
  rules: {
    'filename-class-match': filenameClassMatch,
  },
};
