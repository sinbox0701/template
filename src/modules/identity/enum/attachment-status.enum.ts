/** 부착 상태. 재부여는 상태 되돌림이 아니라 **새 행**이다 — detached 행은 감사 이력으로 남는다. */
export enum AttachmentStatus {
  ATTACHED = 'attached',
  DETACHED = 'detached',
}
