import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';

import { ApiDataResponse, ApiPageResponse, R } from '@/common/base/response';
import { Requires } from '@/lib/access-control';

import { CreatePolicyRequest } from '../dto/create-policy.dto';
import { GetPolicyListRequest, PolicyData } from '../dto/get-policy.dto';
import { UpdatePolicyRequest } from '../dto/update-policy.dto';
import { PolicyService } from '../service/policy.service';

/**
 * 정책 관리 — 세팅 화면용. 문서는 저장 시 statement 스키마(zod)로 검증된다.
 * 인가: 해당 관리 정책(read·manage 계열)이 부착된 주체만 통과(관리 팀 천장 + 관리 정책 부여).
 */
@Controller('policies')
export class PolicyController {
  constructor(private readonly service: PolicyService) {}

  /** 정책 생성 — 문서 형식·미등록 액션 코드는 400. */
  @Requires('policy:manage')
  @Post()
  @ApiDataResponse(PolicyData, 201)
  async create(@Body() body: CreatePolicyRequest) {
    return R.data(await this.service.createPolicy(body));
  }

  /** 정책 목록. */
  @Requires('policy:read')
  @Get()
  @ApiPageResponse(PolicyData)
  async getList(@Query() query: GetPolicyListRequest) {
    return R.page(await this.service.getPolicyList(query));
  }

  /** 정책 단건. */
  @Requires('policy:read')
  @Get(':id')
  @ApiDataResponse(PolicyData)
  async getDetail(@Param('id') id: number) {
    return R.data(await this.service.getPolicy(id));
  }

  /** 정책 수정 — builtin은 409. */
  @Requires('policy:manage')
  @Patch(':id')
  @ApiDataResponse(PolicyData)
  async update(@Param('id') id: number, @Body() body: UpdatePolicyRequest) {
    return R.data(await this.service.updatePolicy(id, body));
  }

  /** 정책 폐기 — 부착 무수정, 다음 판정부터 수집 제외(일괄 회수). builtin은 409. */
  @Requires('policy:manage')
  @Post(':id/deprecate')
  @HttpCode(200)
  @ApiDataResponse(PolicyData)
  async deprecate(@Param('id') id: number) {
    return R.data(await this.service.deprecatePolicy(id));
  }

  /** 정책 삭제(soft) — builtin·부착 이력 있으면 409(회수는 deprecate로). */
  @Requires('policy:manage')
  @Delete(':id')
  @HttpCode(204)
  async delete(@Param('id') id: number): Promise<void> {
    await this.service.deletePolicy(id);
  }
}
