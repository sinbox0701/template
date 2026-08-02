import { ArgumentsHost, Catch, ExceptionFilter, HttpException as NestHttpException, HttpStatus } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { Response } from 'express';

import { HttpException } from '@/common/exceptions';
import { LogSanitizer } from '@/common/utils/log-sanitizer';

import { FrameworkLogger } from '../logger/framework-logger';

@Catch(NestHttpException, Error)
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new FrameworkLogger(HttpExceptionFilter.name);
  private readonly configService: ConfigService;

  constructor(configService: ConfigService) {
    this.configService = configService;
  }

  catch(e: Error | NestHttpException, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();

    if (response.headersSent) {
      this.logger.warn(
        `Headers already sent, cannot send error response: ${request.method} ${request.url} - ${e.message}`,
      );
      return;
    }

    const isDebugDetailEnabled = this.configService.get<boolean>('RESPONSE_DEBUG_DETAIL');

    const status = e instanceof NestHttpException ? e.getStatus() : HttpStatus.INTERNAL_SERVER_ERROR;
    const message = e instanceof NestHttpException ? e.message : 'Internal server error';

    const error = {
      status,
      message,
      timestamp: new Date().toISOString(),
      path: request.url,
      body: request.body,
      stack: e.stack,
      detail: e.message,
    };

    this.logger.error(`${request.method} ${request.url}: ${status} ${message}\n${e.stack}`);

    if (e instanceof HttpException) {
      // Wrapped HttpException — 도메인 예외 팩토리 산출물. 코드/메시지는 정의부의 것 그대로.
      if (isDebugDetailEnabled) e.setDebugDetail(error);
      response.status(status).json(LogSanitizer.sanitize(e.getResponse()));
    } else if (e instanceof NestHttpException) {
      // 프레임워크 예외(AuthGuard 401, ValidationPipe 400, throttler 429 등).
      // debug 여부와 무관하게 **항상 envelope로 감싼다** — dev/prod 응답 형태 불일치 금지.
      // (구현이 debug 분기에서만 감싸면 FE가 두 가지 에러 모양을 처리해야 한다.)
      // 코드는 String(status): common.exception 공통 코드('400'/'401'/'429'…)와 일치.
      // 원본 getResponse()의 message(문자열 | 배열)를 보존한다 — ValidationPipe의 필드별 오류 배열 유실 금지.
      const original = e.getResponse();
      const originalMessage =
        typeof original === 'string' ? original : ((original as { message?: string | string[] }).message ?? message);
      const errorResponse = new HttpException(String(status), originalMessage, status);
      if (isDebugDetailEnabled) errorResponse.setDebugDetail(error);
      response.status(status).json(LogSanitizer.sanitize(errorResponse.getResponse()));
    } else {
      // Unhandled Error
      const errorResponse = new HttpException('500', message, status);
      if (isDebugDetailEnabled) errorResponse.setDebugDetail(error);
      response.status(status).json(LogSanitizer.sanitize(errorResponse.getResponse()));
    }
  }
}
