import { z } from 'zod';

export const MemberProfileUpdateSchema = z.object({
  callsign: z.string().trim().min(1).max(24),
  responsibilities: z.string().trim().max(600),
  focus: z.string().trim().max(600),
  assistantStyle: z.string().trim().max(400),
}).strict();

export const MemberProfileSchema = MemberProfileUpdateSchema.extend({
  memberId: z.string().min(1).max(40),
  updatedAt: z.number().int().nonnegative(),
});
export type MemberProfile = z.infer<typeof MemberProfileSchema>;
export type MemberProfileUpdate = z.infer<typeof MemberProfileUpdateSchema>;
