import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';

import { ApiDataResponse, ApiPageResponse, R } from '@/common/base/response';
import { Requires } from '@/lib/access-control';

import { CreateRoleRequest } from '../dto/create-role.dto';
import { GetRoleListRequest, RoleData } from '../dto/get-role.dto';
import { UpdateRoleRequest } from '../dto/update-role.dto';
import { RoleService } from '../service/role.service';

/**
 * 역할(권한군; Red/Blue…) 관리. 역할은 정책 부착 대상(principal)인 플랫폼 구조 리소스다 —
 * `role:read`/`role:manage`가 부여된 주체(기본은 super_admin 전권 정책)만 통과한다.
 * 전역 bypass는 없다.
 */
@Controller('roles')
export class RoleController {
  constructor(private readonly service: RoleService) {}

  /** 역할 생성. */
  @Requires('role:manage')
  @Post()
  @ApiDataResponse(RoleData, 201)
  async create(@Body() body: CreateRoleRequest) {
    return R.data(await this.service.createRole(body));
  }

  /** 역할 목록. */
  @Requires('role:read')
  @Get()
  @ApiPageResponse(RoleData)
  async getList(@Query() query: GetRoleListRequest) {
    return R.page(await this.service.getRoleList(query));
  }

  /** 역할 단건. */
  @Requires('role:read')
  @Get(':id')
  @ApiDataResponse(RoleData)
  async getDetail(@Param('id') id: number) {
    return R.data(await this.service.getRole(id));
  }

  /** 역할 수정. */
  @Requires('role:manage')
  @Patch(':id')
  @ApiDataResponse(RoleData)
  async update(@Param('id') id: number, @Body() body: UpdateRoleRequest) {
    return R.data(await this.service.updateRole(id, body));
  }

  /** 역할 삭제(soft). */
  @Requires('role:manage')
  @Delete(':id')
  @HttpCode(204)
  async delete(@Param('id') id: number): Promise<void> {
    await this.service.deleteRole(id);
  }
}
