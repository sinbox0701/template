import { Injectable } from '@nestjs/common';

import { TeamRoleSource } from '@/lib/access-control';

import { TeamRepository } from '../repository/team.repository';

/**
 * TeamRoleSource DB 구현 — 팀 ↔ 역할(권한군) 해소.
 * `owner_role_id` condition의 대조값(team→role)과 목록 필터의 역할 확장(role→teams)에 쓰인다.
 * 소량 master라 단순 쿼리로 시작한다 — 병목이면 기동 시 전량 메모리 로드로 최적화.
 */
@Injectable()
export class DbTeamRoleSource implements TeamRoleSource {
  constructor(private readonly teamRepo: TeamRepository) {}

  async resolveRole(teamId: number | string): Promise<number | string | undefined> {
    const team = await this.teamRepo.findById(Number(teamId));
    return team?.role.id; // Ref — ref.id만 사용(미populate 안전)
  }

  async teamsOfRole(roleId: number | string): Promise<ReadonlyArray<number | string>> {
    const teams = await this.teamRepo.find({ role: Number(roleId) });
    return teams.map((team) => team.id);
  }
}
