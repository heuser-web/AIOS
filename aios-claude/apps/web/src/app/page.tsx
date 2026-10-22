import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import MissionControl from '@/components/MissionControl';
import { getRuntime } from '@/server/runtime';
import { bootToken } from '@/server/security';
import { apiToken, HOSTED, readSessionCookie, SESSION_COOKIE } from '@/server/team-auth';
import { crmDestination } from '@/server/hosted-config';

export const dynamic = 'force-dynamic';

const LOCAL_HOST = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/;

/**
 * The primary AIOS view: HUD mode (neural core + floating wings) and Workbench
 * mode, toggled in the top bar. On a Mac the session token is only ever rendered for
 * loopback hosts, so a DNS-rebinding page never receives it. On the hosted HQ the page
 * needs a signed-in founder, and the token it embeds belongs to that founder's session.
 */
export default async function Page() {
  if (HOSTED) {
    const session = readSessionCookie((await cookies()).get(SESSION_COOKIE)?.value ?? null);
    if (!session) redirect('/login');
    const runtime = getRuntime();
    const member = runtime.config.team?.members.find((m) => m.id === session.member);
    if (!member) redirect('/login');
    return <MissionControl token={apiToken(session)} callsign={member.callsign} owner={member.name} memberId={member.id} crmUrl={crmDestination()} hosted />;
  }
  const host = (await headers()).get('host') ?? '';
  if (!LOCAL_HOST.test(host)) {
    return <main style={{ padding: 32, fontFamily: 'ui-monospace, monospace', color: '#9fb' }}>AIOS only answers on localhost.</main>;
  }
  const runtime = getRuntime();
  const team = runtime.config.team;
  const local = team?.members.find((m) => m.id === team.local);
  return <MissionControl token={bootToken()} callsign={local?.callsign ?? runtime.config.callsign} owner={local?.name ?? runtime.config.owner} memberId={local?.id} crmUrl={crmDestination()} hosted={false} />;
}
