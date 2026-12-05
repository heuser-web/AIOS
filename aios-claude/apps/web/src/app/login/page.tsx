import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { LoginForm } from '@/components/LoginForm';
import { getRuntime } from '@/server/runtime';
import { HOSTED, readSessionCookie, SESSION_COOKIE, signInMembers } from '@/server/team-auth';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Sign in · AutoInherit HQ' };

/** The hosted HQ's front door: pick your name, type your access code. */
export default async function LoginPage() {
  if (!HOSTED) redirect('/');
  if (readSessionCookie((await cookies()).get(SESSION_COOKIE)?.value ?? null)) redirect('/');
  const config = getRuntime().config;
  const team = config.team;
  const members = signInMembers(team?.members ?? []).map((m) => ({ id: m.id, name: m.name }));
  const venture = team ? config.projects.find((p) => p.id === team.venture)?.name ?? team.venture : 'AIOS';
  return <LoginForm teamName={team?.name ?? 'AIOS'} venture={venture} members={members} />;
}
