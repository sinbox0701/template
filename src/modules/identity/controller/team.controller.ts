import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';

import { ApiDataResponse, ApiListResponse, ApiPageResponse, R } from '@/common/base/response';
import { Requires } from '@/lib/access-control';

import { CreateTeamRequest } from '../dto/create-team.dto';
import { GetTeamListRequest, TeamData } from '../dto/get-team.dto';
import { TeamRosterData } from '../dto/get-team-roster.dto';
import { UpdateTeamRequest } from '../dto/update-team.dto';
import { TeamService } from '../service/team.service';

/**
 * 소속팀 관리. 역할(Role) 아래에 소속팀을 만든다. 팀은 천장(permission boundary) 부착 대상이자
 * 자원 소유 단위인 플랫폼 구조 리소스다 — `team:read`/`team:manage`가 부여된 주체
 * (기본은 super_admin 전권 정책)만 통과한다. 전역 bypass는 없다.
 */
@Controller('teams')
export class TeamController {
  constructor(private readonly service: TeamService) {}

  /** 소속팀 생성. */
  @Requires('team:manage')
  @Post()
  @ApiDataResponse(TeamData, 201)
  async create(@Body() body: CreateTeamRequest) {
    return R.data(await this.service.createTeam(body));
  }

  /** 소속팀 목록. */
  @Requires('team:read')
  @Get()
  @ApiPageResponse(TeamData)
  async getList(@Query() query: GetTeamListRequest) {
    return R.page(await this.service.getTeamList(query));
  }

  /**
   * 팀별 인원 집계(로스터) 대시보드. 복잡 집계 → Kysely ReadModel 경로 예시.
   * (정적 경로이므로 `:id`보다 먼저 선언해야 `/teams/roster`가 `:id`로 매칭되지 않는다.)
   */
  @Requires('team:read')
  @Get('roster')
  @ApiListResponse(TeamRosterData)
  async getRoster() {
    return R.list(await this.service.getTeamRoster());
  }

  /** 소속팀 단건. */
  @Requires('team:read')
  @Get(':id')
  @ApiDataResponse(TeamData)
  async getDetail(@Param('id') id: number) {
    return R.data(await this.service.getTeam(id));
  }

  /** 소속팀 수정. */
  @Requires('team:manage')
  @Patch(':id')
  @ApiDataResponse(TeamData)
  async update(@Param('id') id: number, @Body() body: UpdateTeamRequest) {
    return R.data(await this.service.updateTeam(id, body));
  }

  /** 소속팀 삭제(soft). */
  @Requires('team:manage')
  @Delete(':id')
  @HttpCode(204)
  async delete(@Param('id') id: number): Promise<void> {
    await this.service.deleteTeam(id);
  }
}
