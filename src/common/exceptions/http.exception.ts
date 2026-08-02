import { HttpException as NestHttpException } from '@nestjs/common';

export class HttpException extends NestHttpException {
  private exceptionCode: string;
  private debugDetail?: object;

  /**
   * @param message 단일 메시지 또는 필드별 메시지 배열(ValidationPipe 400의 message 배열 보존용).
   *   envelope의 error.message에는 원형 그대로 실리고, Error.message는 문자열이어야 하므로 join한다.
   */
  constructor(code: string, message: string | string[], httpCode: number) {
    super({ success: false, error: { code, message } }, httpCode);
    this.message = Array.isArray(message) ? message.join(', ') : message;
    this.exceptionCode = code;
  }

  getCode(): string {
    return this.exceptionCode;
  }

  setDebugDetail(debugDetail: object): void {
    this.debugDetail = debugDetail;
  }

  getResponse(): string | object {
    const response = super.getResponse();
    if (typeof response === 'string') return response;
    if (this.debugDetail) return { ...response, debugDetail: this.debugDetail };
    return response;
  }
}
