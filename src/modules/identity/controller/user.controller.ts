import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';

import { ApiDataResponse, ApiPageResponse, R } from '@/common/base/response';
import { AuthSubject, CurrentUser, Requires, toPolicyActor } from '@/lib/access-control';

import { CreateUserRequest } from '../dto/create-user.dto';
import { GetUserListRequest, UserData } from '../dto/get-user.dto';
import { UpdateUserRequest } from '../dto/update-user.dto';
import { UserService } from '../service/user.service';

/**
 * 사용자 관리. Tier1(@Requires)은 `user:read`/`user:manage` kind 게이트(statement 1차 판정)를,
 * 2차(service)는 대상 계정의 실물 속성(`target.team_id`/`target.user_id`) 확정 대조를 본다.
 * actor는 @CurrentUser → toPolicyActor로 변환해 넘긴다.
 */
@Controller('users')
export class UserController {
  constructor(private readonly service: UserService) {}

  /** 사용자 생성. (2차: 생성될 계정의 소속팀 기준 목적지 판정) */
  @Requires('user:manage')
  @Post()
  @ApiDataResponse(UserData, 201)
  async create(@CurrentUser() actor: AuthSubject, @Body() body: CreateUserRequest) {
    return R.data(await this.service.createUser(toPolicyActor(actor), body));
  }

  /** 사용자 목록 조회. (인가 스코프를 WHERE로 주입 — 조건부 위임은 자기 팀 범위만 보인다) */
  @Requires('user:read')
  @Get()
  @ApiPageResponse(UserData)
  async getList(@CurrentUser() actor: AuthSubject, @Query() query: GetUserListRequest) {
    return R.page(await this.service.getUserList(toPolicyActor(actor), query));
  }

  /** 사용자 단건 조회. (2차: 대상 속성 확정 대조 — 거부는 404 마스킹) */
  @Requires('user:read')
  @Get(':id')
  @ApiDataResponse(UserData)
  async getDetail(@CurrentUser() actor: AuthSubject, @Param('id') id: number) {
    return R.data(await this.service.getUser(toPolicyActor(actor), id));
  }

  /** 사용자 수정. (2차: 대상 속성 확정 대조) */
  @Requires('user:manage')
  @Patch(':id')
  @ApiDataResponse(UserData)
  async update(@CurrentUser() actor: AuthSubject, @Param('id') id: number, @Body() body: UpdateUserRequest) {
    return R.data(await this.service.updateUser(toPolicyActor(actor), id, body));
  }

  /** 사용자 삭제(soft). (2차: 대상 속성 확정 대조 + 활성 세션 즉시 회수) */
  @Requires('user:manage')
  @Delete(':id')
  @HttpCode(204)
  async delete(@CurrentUser() actor: AuthSubject, @Param('id') id: number): Promise<void> {
    await this.service.deleteUser(toPolicyActor(actor), id);
  }
}
