import { FrameworkLogger } from '@/core/logger/framework-logger';

/**
 * 의도적으로 실패·거부를 주입하는 스펙에서 로거 출력을 침묵시킨다.
 *
 * 그런 케이스는 "실패해도 흐름이 이어진다"를 검증하므로 서비스가 error/warn 을 남기는 것이 **정상**인데,
 * 그대로 두면 통과한 CI 출력에 스택이 쏟아져 진짜 실패를 가린다.
 *
 * **범위 주의**: `describe` 안에서 호출하면 그 블록에만 적용된다 — 실패 주입 케이스가 파일 일부라면
 * 파일 최상위 대신 해당 `describe` 안에서 부르는 편이 안전하다(정상 경로의 예기치 못한 로그까지
 * 삼키지 않도록). 로그 호출 자체를 단언해야 하면 이 헬퍼 대신 개별 spy 를 쓸 것.
 */
export function silenceFrameworkLogger(): void {
  const spies: jest.SpyInstance[] = [];

  beforeAll(() => {
    spies.push(
      jest.spyOn(FrameworkLogger.prototype, 'error').mockImplementation(() => undefined),
      jest.spyOn(FrameworkLogger.prototype, 'warn').mockImplementation(() => undefined),
    );
  });

  afterAll(() => {
    // 자기가 건 spy 만 되돌린다 — restoreAllMocks 는 스펙이 따로 건 spy 까지 건드린다.
    spies.forEach((spy) => spy.mockRestore());
    spies.length = 0;
  });
}
