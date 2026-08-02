import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';

import { TokenService } from '@/modules/auth/service/token.service';
import { AuthIdentity } from '@/modules/auth/user-credential.port';

interface MockJwt {
  signAsync: jest.Mock;
}

function buildMockJwt(overrides: Partial<MockJwt> = {}): MockJwt {
  return {
    signAsync: jest.fn().mockResolvedValue('signed.jwt.token'),
    ...overrides,
  };
}

const identity: AuthIdentity = {
  id: 42,
  teamId: 2,
  roleId: 3,
};

describe('TokenService.signAccessToken', () => {
  let jwt: MockJwt;
  let service: TokenService;

  beforeEach(() => {
    jwt = buildMockJwt();
    service = new TokenService(jwt as unknown as JwtService, {} as ConfigService);
  });

  it('access token 페이로드를 AuthIdentity(판정 재료 2축)로 구성한다', async () => {
    const { token, jti } = await service.signAccessToken(identity, 0);

    expect(token).toBe('signed.jwt.token');
    expect(jti).toEqual(expect.any(String));

    const payload = jwt.signAsync.mock.calls[0][0];
    expect(payload).toMatchObject({
      sub: 42,
      jti,
      typ: 'access', // AuthGuard가 RT 오용을 거부하기 위한 타입 표식
      epoch: 0, // 세션 epoch 클레임(사용자 단위 무효화 판정)
      teamId: 2,
      roleId: 3,
    });
    // 전역 bypass 클레임은 없다 — 전권도 정책 부착으로 표현한다.
    expect(payload).not.toHaveProperty('globalRoles');
  });

  it('미배정(null) 축도 클레임에 그대로 실린다 — 가드가 null로 매핑한다', async () => {
    await service.signAccessToken({ id: 42, teamId: null, roleId: null }, 0);
    const payload = jwt.signAsync.mock.calls[0][0];
    expect(payload).toMatchObject({ teamId: null, roleId: null });
  });

  it('jti는 발급마다 달라진다(blocklist 키)', async () => {
    const a = await service.signAccessToken(identity, 0);
    const b = await service.signAccessToken(identity, 0);
    expect(a.jti).not.toBe(b.jti);
  });

  it('발급 시점 epoch가 클레임에 실린다', async () => {
    await service.signAccessToken(identity, 7);
    expect(jwt.signAsync.mock.calls[0][0]).toMatchObject({ epoch: 7 });
  });
});

describe('TokenService.signRefreshToken', () => {
  it('refresh token 페이로드는 family/jti/typ만 담는다 (판정 재료 없음 — refresh 시 재조회)', async () => {
    const jwt = buildMockJwt();
    const config = {
      getOrThrow: jest.fn((key: string) => (key === 'auth.refreshSecret' ? 'secret' : '7d')),
    } as unknown as ConfigService;
    const service = new TokenService(jwt as unknown as JwtService, config);

    await service.signRefreshToken(42, 'family-1', 'jti-1');

    expect(jwt.signAsync.mock.calls[0][0]).toEqual({ sub: 42, family: 'family-1', jti: 'jti-1', typ: 'refresh' });
  });
});
