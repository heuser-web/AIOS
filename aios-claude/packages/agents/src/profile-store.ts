import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { TeamMember } from '@aios/portfolio';
import { MemberProfileSchema, MemberProfileUpdateSchema, type MemberProfile, type MemberProfileUpdate } from './profile';

/** One profile per authenticated founder. Preferences never change account identity or permissions. */
export class ProfileStore {
  private readonly profiles = new Map<string, MemberProfile>();

  constructor(private readonly members: readonly TeamMember[], private readonly file: string | null = null) {
    if (file && existsSync(file)) {
      const data: unknown = JSON.parse(readFileSync(file, 'utf8'));
      if (!Array.isArray(data)) throw new Error('Invalid profile storage.');
      for (const row of data) {
        const parsed = MemberProfileSchema.safeParse(row);
        if (parsed.success && members.some((member) => member.id === parsed.data.memberId)) this.profiles.set(parsed.data.memberId, parsed.data);
      }
    }
  }

  get(memberId: string): MemberProfile | null {
    const member = this.members.find((candidate) => candidate.id === memberId);
    if (!member) return null;
    const saved = this.profiles.get(memberId);
    if (saved) return { ...saved };
    return {
      memberId, callsign: member.callsign,
      responsibilities: memberId === 'roman' ? 'Product, engineering, and shipping the AutoInherit CRM.' : memberId === 'jansen' ? 'Sales, customer relationships, and growing the AutoInherit pipeline.' : member.role,
      focus: '',
      assistantStyle: 'Be concise and practical. Surface what needs my attention and end with a clear next step.',
      updatedAt: 0,
    };
  }

  update(memberId: string, input: MemberProfileUpdate): MemberProfile {
    if (!this.get(memberId)) throw new Error('Unknown team member.');
    const profile = { ...MemberProfileUpdateSchema.parse(input), memberId, updatedAt: Date.now() };
    const next = new Map(this.profiles);
    next.set(memberId, profile);
    if (this.file) {
      mkdirSync(dirname(this.file), { recursive: true });
      const temp = `${this.file}.${process.pid}.tmp`;
      writeFileSync(temp, JSON.stringify([...next.values()]), 'utf8');
      renameSync(temp, this.file);
    }
    this.profiles.set(memberId, profile);
    return { ...profile };
  }
}
