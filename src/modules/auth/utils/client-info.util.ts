import { Request } from 'express';
import { isIP } from 'net';

import { SessionClientInfo, SessionDeviceType } from '../session-ledger.port';

/**
 * 세션 원장용 클라이언트 정보 수집 — HTTP 계층(컨트롤러) 전용.
 * ip는 trust proxy 설정(bootstrap)이 반영된 `req.ip`를 쓰되, inet 컬럼에 못 들어가는
 * 형식(XFF 오염 등)은 `0.0.0.0`으로 폴백한다 — 수집 실패가 로그인 실패로 번지지 않게.
 * deviceInfo는 외부 UA 파서 없이 대분류만 한다(원문은 userAgent 컬럼에 남는다).
 */
export function extractClientInfo(req: Request): SessionClientInfo {
  const userAgent = req.headers['user-agent'] ?? '';
  const candidate = req.ip ?? req.socket?.remoteAddress ?? '';
  return {
    ip: isIP(candidate) ? candidate : '0.0.0.0',
    userAgent,
    deviceInfo: classifyDevice(userAgent),
  };
}

function classifyDevice(userAgent: string): SessionDeviceType {
  if (!userAgent) return SessionDeviceType.UNKNOWN;
  if (/iPad|Tablet/i.test(userAgent)) return SessionDeviceType.TABLET;
  if (/Mobi|Android.+Mobile|iPhone/i.test(userAgent)) return SessionDeviceType.MOBILE;
  return SessionDeviceType.PC;
}
