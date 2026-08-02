import { Ref, ref } from '@mikro-orm/core';
import { Entity, Enum, Index, ManyToOne, Property } from '@mikro-orm/decorators/legacy';

import { BaseEntity } from '@/common/base/base.entity';

import { TeamPosition } from '../enum/team-position.enum';

import { Team } from './team.entity';

/**
 * 사용자. 소속팀(Team)에 1개 속하며 팀 내 직위(LEADER/MEMBER)를 가진다.
 *
 * 판정 재료 2축(팀/역할)은 team·team.role로 전이된다 — AT 클레임(`teamId`/`roleId`)의 출처.
 * 전역 bypass 필드는 없다: 관리자 전권도 정책 부착(super_admin statement)으로 표현한다.
 * 직위(position)는 조직 메타데이터다 — 권한은 정책 부착이 결정하며, 팀장 위임은
 * `user:*` + `target.team_id` 조건 정책을 부착해 표현한다.
 */
@Entity()
// email unique는 partial index(soft-delete 후 동일 이메일 재가입 허용).
@Index({
  name: 'users_email_active_uq',
  expression:
    'create unique index if not exists "users_email_active_uq" on "users" ("email") where "deleted_at" is null',
})
export class User extends BaseEntity {
  @Property({ type: 'varchar', length: 255 })
  email!: string;

  /** argon2 해시. 직렬화에서 제외(hidden). */
  @Property({ type: 'varchar', length: 255, hidden: true, lazy: true })
  password!: string;

  @Property({ type: 'varchar', length: 100 })
  name!: string;

  // FK 컬럼은 인덱스 필수(10-query-strategy): JOIN seq scan + 부모 삭제 시 자식 풀스캔/락 방지.
  @ManyToOne(() => Team, { ref: true, index: true })
  team!: Ref<Team>;

  @Enum(() => TeamPosition)
  position!: TeamPosition;

  static create(params: {
    email: string;
    passwordHash: string;
    name: string;
    team: Team;
    position: TeamPosition;
  }): User {
    const user = new User();
    user.email = params.email;
    user.password = params.passwordHash;
    user.name = params.name;
    user.team = ref(params.team);
    user.position = params.position;
    return user;
  }

  updateProfile(name: string): void {
    this.name = name;
  }

  changePosition(position: TeamPosition): void {
    this.position = position;
  }

  changePassword(passwordHash: string): void {
    this.password = passwordHash;
  }
}
