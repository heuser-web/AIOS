import { headers } from 'next/headers';
import MissionControl from '@/components/MissionControl';
import { getRuntime } from '@/server/runtime';
import { bootToken } from '@/server/security';

export const dynamic = 'force-dynamic';

const LOCAL_HOST = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/;

/**
 * The primary AIOS view: HUD mode (neural core + floating wings) and Workbench
 * mode, toggled in the top bar. The session token is only ever rendered for
 * loopback hosts, so a DNS-rebinding page never receives it.
 */
export default async function Page() {
  const host = (await headers()).get('host') ?? '';
  if (!LOCAL_HOST.test(host)) {
    return <main style={{ padding: 32, fontFamily: 'ui-monospace, monospace', color: '#9fb' }}>AIOS only answers on localhost.</main>;
  }
  const runtime = getRuntime();
  return <MissionControl token={bootToken()} callsign={runtime.config.callsign} owner={runtime.config.owner} />;
}
