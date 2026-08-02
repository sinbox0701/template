import { Inject, Injectable } from '@nestjs/common';

import { FrameworkLogger } from '@/core/logger/framework-logger';
import { PolicyCacheInvalidator, PolicyDocument, policyDocumentSchema } from '@/lib/access-control';

import { CreatePolicyRequest } from '../dto/create-policy.dto';
import { GetPolicyListRequest, PolicyData } from '../dto/get-policy.dto';
import { UpdatePolicyRequest } from '../dto/update-policy.dto';
import { Policy } from '../entity/policy.entity';
import { POLICY_EXCEPTIONS } from '../exception/policy.exception';
import { POLICY_CACHE_INVALIDATOR } from '../identity.tokens';
import { PolicyRepository } from '../repository/policy.repository';
import { PolicyAttachmentRepository } from '../repository/policy-attachment.repository';

/**
 * 정책 문서 유스케이스 — 문서의 유일한 저장 관문. 저장 전 zod(statement 스키마) 검증으로
 * 형식 오류·미등록 액션 코드를 400으로 거부한다. builtin 불변·중복 폐기는 엔티티 가드가 던진다.
 *
 * deprecated = **일괄 회수 스위치**: 부착 행을 건드리지 않고 status만 꺾는다 — 유효 문서
 * 수집(findEffectivePolicies)이 active만 모으므로 다음 판정부터 자동 제외된다.
 */
@Injectable()
export class PolicyService {
  private readonly logger = new FrameworkLogger(PolicyService.name);

  constructor(
    private readonly repo: PolicyRepository,
    private readonly attachmentRepo: PolicyAttachmentRepository,
    @Inject(POLICY_CACHE_INVALIDATOR) private readonly cacheInvalidator: PolicyCacheInvalidator,
  ) {}

  async createPolicy(dto: CreatePolicyRequest): Promise<PolicyData> {
    if (await this.repo.findByName(dto.name)) {
      throw POLICY_EXCEPTIONS.NAME_DUPLICATED();
    }
    const document = this.parseDocument(dto.document);
    const policy = Policy.create({ name: dto.name, document }); // builtin은 API로 못 만든다(시드 전용)
    await this.repo.save(policy);
    this.logger.log(`createPolicy id=${policy.id}`);
    return this.toData(policy);
  }

  /** 없으면 예외(getBy 시맨틱). */
  async getPolicy(id: number): Promise<PolicyData> {
    return this.toData(await this.getOrThrow(id));
  }

  async getPolicyList(query: GetPolicyListRequest): Promise<{ list: PolicyData[]; count: number }> {
    const { list, count } = await this.repo.searchPage(query);
    return { list: list.map((policy) => this.toData(policy)), count };
  }

  async updatePolicy(id: number, dto: UpdatePolicyRequest): Promise<PolicyData> {
    const policy = await this.getOrThrow(id);
    if (dto.name !== undefined && dto.name !== policy.name) {
      if (await this.repo.findByName(dto.name)) {
        throw POLICY_EXCEPTIONS.NAME_DUPLICATED();
      }
      policy.rename(dto.name); // builtin이면 엔티티가 409
    }
    if (dto.document !== undefined) {
      policy.replaceDocument(this.parseDocument(dto.document)); // builtin이면 엔티티가 409
    }
    await this.repo.save(policy);
    await this.cacheInvalidator.invalidate(); // 문서가 바뀌었을 수 있다 — 캐시 재로드
    this.logger.log(`updatePolicy id=${id}`);
    return this.toData(policy);
  }

  /** 폐기 — 부착 행 무수정, 다음 판정부터 수집 제외(일괄 회수). builtin·중복 폐기는 엔티티가 409. */
  async deprecatePolicy(id: number): Promise<PolicyData> {
    const policy = await this.getOrThrow(id);
    policy.deprecate();
    await this.repo.save(policy);
    await this.cacheInvalidator.invalidate(); // 일괄 회수를 전 인스턴스 캐시에 즉시 반영
    this.logger.log(`deprecatePolicy id=${id} — 일괄 회수 스위치`);
    return this.toData(policy);
  }

  /** 삭제(soft) — builtin·부착 이력이 있으면 거부(감사 이력 보존, 회수는 deprecate로). */
  async deletePolicy(id: number): Promise<void> {
    const policy = await this.getOrThrow(id);
    if (policy.isBuiltin) throw POLICY_EXCEPTIONS.BUILTIN_IMMUTABLE();
    if ((await this.attachmentRepo.countByPolicy(id)) > 0) {
      throw POLICY_EXCEPTIONS.HAS_ATTACHMENTS();
    }
    await this.repo.cascadeSoftDeleteAndFlush(policy);
    await this.cacheInvalidator.invalidate();
    this.logger.log(`deletePolicy id=${id}`);
  }

  /** zod 검증 — 실패 시 400. 이슈 상세는 debugDetail(개발 응답)·로그로만 노출한다(메시지는 고정). */
  private parseDocument(raw: Record<string, unknown>): PolicyDocument {
    const result = policyDocumentSchema.safeParse(raw);
    if (!result.success) {
      const issues = result.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message }));
      this.logger.warn(`parseDocument 거부 — ${JSON.stringify(issues)}`);
      const exception = POLICY_EXCEPTIONS.INVALID_DOCUMENT();
      exception.setDebugDetail({ issues });
      throw exception;
    }
    return result.data;
  }

  private async getOrThrow(id: number): Promise<Policy> {
    const policy = await this.repo.findById(id);
    if (!policy) {
      throw POLICY_EXCEPTIONS.NOT_FOUND();
    }
    return policy;
  }

  private toData(policy: Policy): PolicyData {
    return {
      id: policy.id,
      name: policy.name,
      document: policy.document as unknown as Record<string, unknown>,
      isBuiltin: policy.isBuiltin,
      status: policy.status,
    };
  }
}
