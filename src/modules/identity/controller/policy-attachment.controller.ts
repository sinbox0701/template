import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';

import { ApiDataResponse, ApiPageResponse, R } from '@/common/base/response';
import { AuthSubject, CurrentUser, Requires } from '@/lib/access-control';

import { AttachPolicyRequest } from '../dto/attach-policy.dto';
import { GetPolicyAttachmentListRequest, PolicyAttachmentData } from '../dto/get-policy-attachment.dto';
import { AttachmentActor, PolicyAttachmentService } from '../service/policy-attachment.service';

/**
 * 정책 부착 관리. `@Requires`(`attachment:read`/`attachment:manage`)는 API 진입 게이트이고,
 * **부착/회수 자체는 서비스가 principal 축별 액션으로 다시 판정한다**
 * (``{user,team,role}:attach_policy`` — bypass 없음). 관리자는 전권(super_admin) 정책으로
 * 세 축을 커버하고, 팀장은 `user:attach_policy` + `target.team_id` 조건 부여로
 * 자기 팀원 개인 부착만 가능하다 — 권한 상승(자기 천장에 전권 부착)은 축별 액션이 막는다.
 */
@Controller('policy-attachments')
export class PolicyAttachmentController {
  constructor(private readonly service: PolicyAttachmentService) {}

  /**
   * 부착 actor — 판정 재료 + 감사 id. `PolicyActor`와 달리 `userId`가 number 고정이고
   * `system` 스위치(시드 전용)를 갖는 별도 계약이라 공용 매핑(toPolicyActor)을 쓰지 않는다.
   */
  private toAttachmentActor(subject: AuthSubject): AttachmentActor {
    return {
      userId: Number(subject.id),
      teamId: subject.teamId,
      roleId: subject.roleId,
    };
  }

  /** 정책 부착 — 같은 (정책, 대상) 활성 부착은 1개만(중복 409). 폐기 정책은 409. */
  @Requires('attachment:manage')
  @Post()
  @ApiDataResponse(PolicyAttachmentData, 201)
  async attach(@CurrentUser() subject: AuthSubject, @Body() body: AttachPolicyRequest) {
    return R.data(await this.service.attach(this.toAttachmentActor(subject), body));
  }

  /** 부착 목록(이력 포함) — 정책/principal 축 필터. */
  @Requires('attachment:read')
  @Get()
  @ApiPageResponse(PolicyAttachmentData)
  async getList(@Query() query: GetPolicyAttachmentListRequest) {
    return R.page(await this.service.getAttachmentList(query));
  }

  /** 부착 회수 — detached 꺾기(이력 보존, 행 삭제 아님). 다음 판정부터 즉시 제외. */
  @Requires('attachment:manage')
  @Post(':id/detach')
  @HttpCode(200)
  @ApiDataResponse(PolicyAttachmentData)
  async detach(@CurrentUser() subject: AuthSubject, @Param('id') id: number) {
    return R.data(await this.service.detach(this.toAttachmentActor(subject), id));
  }
}
