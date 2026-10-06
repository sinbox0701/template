import { normalizeEndOfDay, parseDurationToSeconds } from '@/common/utils/time.util';

const DEFAULT_SECONDS = 7 * 24 * 60 * 60;

describe('normalizeEndOfDay', () => {
  it.each([
    ['UTC 자정은 같은 날 23:59:59.999Z 가 된다', '2026-03-15T00:00:00.000Z', '2026-03-15T23:59:59.999Z'],
    ['이미 일말이면 같은 값', '2026-03-15T23:59:59.999Z', '2026-03-15T23:59:59.999Z'],
    ['+09:00 자정은 UTC 기준 전날로 정규화된다', '2026-03-15T00:00:00+09:00', '2026-03-14T23:59:59.999Z'],
    ['윤일도 같은 날 일말로 정규화된다', '2024-02-29T12:00:00Z', '2024-02-29T23:59:59.999Z'],
  ])('%s', (_name, input, expected) => {
    expect(normalizeEndOfDay(new Date(input)).toISOString()).toBe(expected);
  });

  it('입력 Date 를 변경하지 않는다', () => {
    const input = new Date('2026-03-15T00:00:00.000Z');
    const before = input.getTime();

    const result = normalizeEndOfDay(input);

    expect(input.getTime()).toBe(before);
    expect(result).not.toBe(input);
  });
});

describe('parseDurationToSeconds', () => {
  it.each([
    ['60s', 60],
    ['30m', 1800],
    ['15m', 900],
    ['3h', 10800],
    ['7d', 604800],
    ['1d', 86400],
  ])('%s → %d 초', (input, expected) => {
    expect(parseDurationToSeconds(input)).toBe(expected);
  });

  it.each([
    ['0s', 0],
    ['0m', 0],
    ['0h', 0],
    ['0d', 0],
    ['007d', 604800],
  ])('경계값 %s → %d 초', (input, expected) => {
    expect(parseDurationToSeconds(input)).toBe(expected);
  });

  it.each(['', '7', 'd', '7w', '7D', '1.5h', '-1h', ' 7d', '7d ', '1h30m'])(
    '잘못된 형식 %j 은 기본값 7일(604800)',
    (input) => {
      expect(parseDurationToSeconds(input)).toBe(DEFAULT_SECONDS);
    },
  );
});
