import { z } from 'zod';

/**
 * The founders' channel: notes, asks and decisions one founder leaves for the other,
 * said to J.A.R.V.I.S. ("tell Jansen the Reno firm wants a demo") or typed on the board.
 * Isomorphic: the HUD validates the same shapes the server stores.
 */

export const TEAM_KINDS = ['note', 'idea', 'ask', 'decision'] as const;
export const TeamKindSchema = z.enum(TEAM_KINDS);
export type TeamKind = z.infer<typeof TeamKindSchema>;

export const TEAM_KIND_LABEL: Record<TeamKind, string> = { note: 'Note', idea: 'Idea', ask: 'Ask', decision: 'Decision' };

export const TeamMessageSchema = z.object({
  id: z.string(),
  at: z.number(),
  /** Member id of the author. */
  from: z.string(),
  kind: TeamKindSchema,
  text: z.string().min(1).max(2000),
  /** Member id it is addressed to; absent means the whole team. */
  to: z.string().optional(),
  /** The shared message being replied to; replies remain visible to both founders. */
  replyTo: z.string().min(1).max(64).optional(),
  /** Where it was said: by voice, typed in the command box, on the board, or relayed from a founder's Mac. */
  via: z.enum(['voice', 'text', 'board', 'mac']).default('board'),
  /** Asks are closed by whoever did them. */
  done: z.object({ by: z.string(), at: z.number() }).optional(),
});
export type TeamMessage = z.infer<typeof TeamMessageSchema>;

export const TeamMemberInfoSchema = z.object({
  id: z.string(),
  name: z.string(),
  fullName: z.string().optional(),
  role: z.string(),
  callsign: z.string(),
});
export type TeamMemberInfo = z.infer<typeof TeamMemberInfoSchema>;

/** GET /api/team: the thread, my read marker, who is online. */
export const TeamStateSchema = z.object({
  name: z.string(),
  venture: z.string(),
  me: z.string().nullable(),
  members: z.array(TeamMemberInfoSchema),
  messages: z.array(TeamMessageSchema),
  lastRead: z.number(),
  online: z.array(z.string()),
});
export type TeamState = z.infer<typeof TeamStateSchema>;

export const TeamPostRequestSchema = z.object({
  text: z.string().trim().min(1).max(2000),
  kind: TeamKindSchema.default('note'),
  to: z.string().max(40).optional(),
  replyTo: z.string().min(1).max(64).optional(),
});
export type TeamPostRequest = z.infer<typeof TeamPostRequestSchema>;

export const TeamActionRequestSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('read'), at: z.number().int().nonnegative() }),
  z.object({ action: z.literal('done'), id: z.string().min(1).max(64), done: z.boolean() }),
]);
export type TeamActionRequest = z.infer<typeof TeamActionRequestSchema>;

/** Messages another member left since `lastRead`, addressed to me or to everyone. */
export function unreadFor(messages: readonly TeamMessage[], me: string, lastRead: number): TeamMessage[] {
  return messages.filter((m) => m.from !== me && m.at > lastRead && (!m.to || m.to === me));
}

/** Asks waiting on me: addressed to me, or to everyone by someone else, and not done. */
export function asksFor(messages: readonly TeamMessage[], me: string): TeamMessage[] {
  return messages.filter((m) => m.kind === 'ask' && !m.done && m.from !== me && (!m.to || m.to === me));
}

/** Asks I left that nobody has closed yet. */
export function asksBy(messages: readonly TeamMessage[], me: string): TeamMessage[] {
  return messages.filter((m) => m.kind === 'ask' && !m.done && m.from === me);
}
