import { Injectable } from '@nestjs/common';
import { EntityManager } from '@mikro-orm/postgresql';

import { BaseRepository } from '@/common/base/base.repository';

import { GetPolicyListRequest } from '../dto/get-policy.dto';
import { Policy } from '../entity/policy.entity';

@Injectable()
export class PolicyRepository extends BaseRepository<Policy> {
  constructor(em: EntityManager) {
    super(em, Policy);
  }

  findById(id: number): Promise<Policy | null> {
    return this.findOne({ id });
  }

  findByName(name: string): Promise<Policy | null> {
    return this.findOne({ name });
  }

  /**
   * builtin 프리셋 조회 — **부트스트랩·시더는 반드시 이 경로를 쓴다**. 이름은 사용자가 선점할 수
   * 있어 `findByName`으로 프리셋을 찾으면 사용자가 만든 임의 정책을 집을 수 있다(예: 전권 정책을
   * 오인해 부착). `builtinKey`는 사용자 생성 경로에서 설정 불가라 그 혼동이 없다.
   */
  findByBuiltinKey(builtinKey: string): Promise<Policy | null> {
    return this.findOne({ builtinKey });
  }

  searchPage(query: GetPolicyListRequest): Promise<{ list: Policy[]; count: number }> {
    return this.findPage(query.q ? { name: { $ilike: `%${query.q}%` } } : {}, {
      offset: query.offset,
      limit: query.limit,
      orderBy: { createdAt: 'DESC' },
    });
  }
}
