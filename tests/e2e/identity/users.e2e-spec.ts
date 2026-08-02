import { CanActivate, ExecutionContext, INestApplication, ValidationPipe } from '@nestjs/common';
import { APP_GUARD, Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';

import { Request } from 'express';
import request from 'supertest';

import { UnauthorizedException } from '@/common/exceptions';
import {
  ACCESS_POLICY_PROVIDER,
  AuthSubject,
  InMemoryPolicyDocumentSource,
  PolicyDocument,
  PolicyGuard,
  StatementAccessPolicyProvider,
} from '@/lib/access-control';
import { UserController } from '@/modules/identity/controller/user.controller';
import { TeamPosition } from '@/modules/identity/enum/team-position.enum';
import { UserService } from '@/modules/identity/service/user.service';

/**
 * 사용자 API E2E (경량 패턴) — HTTP 파이프라인만 검증한다:
 *  - Tier0 인증(401), Tier1 statement 1차 판정(@Requires + 실제 PolicyGuard + 실제 evaluator +
 *    인메모리 정책 부착), ValidationPipe(400), 응답 포맷.
 * 2차 판정(대상 확정 대조)·DB 쿼리는 integration에서 검증하므로 여기선 UserService를 mock한다.
 *
 * 정책 세팅: READER 역할엔 user:read만, MANAGER 역할엔 user:read+manage 부여. 전역 bypass는
 * 없으므로 "전권"도 정책 문서(actions:['*'])로 표현된다 — 구 SUPER의 statement 표현.
 */
const TEAM = 7;
const READER_ROLE = 1;
const MANAGER_ROLE = 2;
const ADMIN_ROLE = 3;

const userRead: PolicyDocument = {
  statements: [{ effect: 'allow', actions: ['user:read'], resources: ['res:user/*'] }],
};
const userManage: PolicyDocument = {
  statements: [{ effect: 'allow', actions: ['user:read', 'user:manage'], resources: ['res:user/*'] }],
};
const fullAccess: PolicyDocument = { statements: [{ effect: 'allow', actions: ['*'], resources: ['res:*'] }] };

const policySource = new InMemoryPolicyDocumentSource({
  // 천장(팀 부착) — 계정 관리 어휘를 커버한다. 천장이 없으면 부여가 있어도 no-ceiling.
  ceiling: { [TEAM]: [userManage] },
  roleGrants: {
    [READER_ROLE]: [userRead],
    [MANAGER_ROLE]: [userManage],
    [ADMIN_ROLE]: [fullAccess],
  },
});

/** x-test-role 헤더로 주체를 시뮬레이션하는 Tier0 가드. 헤더 없으면 401. */
class HeaderAuthGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<Request & { user?: AuthSubject }>();
    const role = req.headers['x-test-role'] as string | undefined;
    if (!role) throw new UnauthorizedException('인증이 필요합니다.');
    const roleId =
      role === 'reader' ? READER_ROLE : role === 'manager' ? MANAGER_ROLE : role === 'admin' ? ADMIN_ROLE : 99;
    req.user = { id: 1, jti: 't', teamId: TEAM, roleId };
    return true;
  }
}

const mockUserService = {
  createUser: jest
    .fn()
    .mockResolvedValue({ id: 1, email: 'a@x.com', name: '에이', teamId: TEAM, position: TeamPosition.MEMBER }),
  getUserList: jest.fn().mockResolvedValue({ list: [], count: 0 }),
  getUser: jest.fn(),
  updateUser: jest.fn(),
  deleteUser: jest.fn().mockResolvedValue(undefined),
};

describe('Users API (E2E, 경량)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [UserController],
      providers: [
        { provide: UserService, useValue: mockUserService },
        // 실제 statement 판정 — 인메모리 부착 위에서 실제 evaluator가 돈다.
        { provide: ACCESS_POLICY_PROVIDER, useFactory: () => new StatementAccessPolicyProvider(policySource) },
        { provide: APP_GUARD, useClass: HeaderAuthGuard }, // Tier0
        { provide: APP_GUARD, useClass: PolicyGuard }, // Tier1
        Reflector,
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, transform: true, transformOptions: { enableImplicitConversion: true } }),
    );
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  const server = () => app.getHttpServer();
  const body = { email: 'a@x.com', password: 'password123', name: '에이', teamId: TEAM, position: TeamPosition.MEMBER };

  it('인증 없이 접근하면 401', async () => {
    await request(server()).get('/api/users').expect(401);
  });

  it('reader(user:read 부여)는 사용자 목록 조회 가능(200)', async () => {
    await request(server()).get('/api/users').set('x-test-role', 'reader').expect(200);
  });

  it('reader는 사용자 생성 거부(403, Tier1 — user:manage 미부여)', async () => {
    await request(server()).post('/api/users').set('x-test-role', 'reader').send(body).expect(403);
    expect(mockUserService.createUser).not.toHaveBeenCalled();
  });

  it('manager(user:manage 부여)는 사용자 생성 가능(201) + 응답 포맷(data 래핑)', async () => {
    const res = await request(server()).post('/api/users').set('x-test-role', 'manager').send(body).expect(201);
    expect(res.body).toMatchObject({ data: { email: 'a@x.com', teamId: TEAM } });
    expect(mockUserService.createUser).toHaveBeenCalled();
  });

  it('부여 없는 역할은 거부(403, default-deny — 발동 allow 0건)', async () => {
    await request(server()).get('/api/users').set('x-test-role', 'unknown').expect(403);
  });

  it('전권 정책 부착 역할(admin)은 통과(생성 201) — 전역 bypass 대신 정책 문서로 표현', async () => {
    await request(server()).post('/api/users').set('x-test-role', 'admin').send(body).expect(201);
  });

  it('잘못된 입력(이메일 형식/짧은 비번)은 400(ValidationPipe)', async () => {
    await request(server())
      .post('/api/users')
      .set('x-test-role', 'manager')
      .send({ ...body, email: 'not-email', password: '123' })
      .expect(400);
  });
});
