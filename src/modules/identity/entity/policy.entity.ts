import { Entity, Enum, Index, Property } from '@mikro-orm/decorators/legacy';

import { VersionedEntity } from '@/common/base/versioned.entity';
import { PolicyDocument } from '@/lib/access-control';

import { PolicyStatus } from '../enum/policy-status.enum';
import { POLICY_EXCEPTIONS } from '../exception/policy.exception';

/**
 * 권한 조각(기능 단위) — statement 문서의 저장 단위. 문서는 저장 시 `policyDocumentSchema`(zod)로
 * 검증한다(정책 서비스 소관). builtin(설치 시 프리셋)은 수정·폐기 불가 — 자기 상태로 판단
 * 가능한 규칙이라 엔티티 전이 메서드가 직접 거부한다(삭제 차단은 서비스 소관).
 * deprecated면 evaluator가 문서 수집에서 제외한다(일괄 회수).
 *
 * 도메인 내부 테이블 — 외부 FK·직접 조인 금지. 권한은 판정 엔진 API로만 소비한다.
 */
@Entity()
// name unique는 partial index(soft-delete 후 동명 재생성 허용).
@Index({
  name: 'policies_name_active_uq',
  expression:
    'create unique index if not exists "policies_name_active_uq" on "policies" ("name") where "deleted_at" is null',
})
// builtin_key도 활성 행만 unique — 근거는 아래 필드 주석(soft-delete 시 키 소각 방지).
@Index({
  name: 'policies_builtin_key_active_uq',
  expression:
    'create unique index if not exists "policies_builtin_key_active_uq" on "policies" ("builtin_key") where "deleted_at" is null',
})
export class Policy extends VersionedEntity {
  @Property({ type: 'varchar', length: 100 })
  name!: string;

  /** statement 배열 문서 `{ statements: [{effect, actions[], resources[], condition?}] }`. jsonb. */
  @Property({ type: 'json' })
  document!: PolicyDocument;

  /** true = 설치 시 프리셋(삭제·수정 불가) / false = 세팅 화면에서 생성. */
  @Property({ type: 'boolean' })
  isBuiltin!: boolean;

  /**
   * 프리셋의 **불변 식별자**(예: `super_admin`). 시드·부트스트랩 시더는 이름이 아니라 이 키로
   * 조회한다 — 이름은 사용자가 선점할 수 있어(`policies_name_active_uq`가 활성 1건만 보장),
   * 이름으로 찾으면 사용자가 만든 임의 정책을 전권 정책으로 오인해 부착할 수 있다.
   * 사용자 생성 정책은 항상 null이라 그 조회에 절대 걸리지 않는다.
   *
   * unique는 name과 같은 **partial index**(활성 행만)다 — 전체 unique면 soft-delete된 프리셋이
   * 키를 계속 점유해, 시드를 다시 돌려도 `ON CONFLICT DO NOTHING`으로 건너뛰고 조회는 필터에
   * 걸려 안 보이는 상태가 된다(키가 영구 소각). 활성 행만 보면 재시드가 자가 치유한다.
   */
  @Property({ type: 'varchar', length: 50, nullable: true })
  builtinKey?: string;

  @Enum(() => PolicyStatus)
  status: PolicyStatus = PolicyStatus.ACTIVE;

  static create(params: { name: string; document: PolicyDocument; isBuiltin?: boolean }): Policy {
    const policy = new Policy();
    policy.name = params.name;
    policy.document = params.document;
    policy.isBuiltin = params.isBuiltin ?? false;
    return policy;
  }

  rename(name: string): void {
    if (this.isBuiltin) throw POLICY_EXCEPTIONS.BUILTIN_IMMUTABLE();
    this.name = name;
  }

  replaceDocument(document: PolicyDocument): void {
    if (this.isBuiltin) throw POLICY_EXCEPTIONS.BUILTIN_IMMUTABLE();
    this.document = document;
  }

  deprecate(): void {
    if (this.isBuiltin) throw POLICY_EXCEPTIONS.BUILTIN_IMMUTABLE();
    if (this.status === PolicyStatus.DEPRECATED) throw POLICY_EXCEPTIONS.ALREADY_DEPRECATED();
    this.status = PolicyStatus.DEPRECATED;
  }
}
