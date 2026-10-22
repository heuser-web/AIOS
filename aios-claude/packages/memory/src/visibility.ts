import type { MemoryRecord } from './types';

/** Attribution is not sharing: conversations and automatically learned preferences stay personal. */
export function memoryVisibleTo(record: MemoryRecord, actor: string | null | undefined): boolean {
  const personal = record.tier === 'working' || record.tier === 'episodic' || record.tags.includes('private') || record.tags.includes('learned');
  return !personal || memoryOwnedBy(record, actor);
}

/** Shared notes can be read by both founders, but only their author may forget them. */
export function memoryOwnedBy(record: MemoryRecord, actor: string | null | undefined): boolean {
  const owners = record.tags.filter((tag) => tag.startsWith('actor:'));
  return actor ? owners.includes(`actor:${actor}`) : owners.length === 0;
}
