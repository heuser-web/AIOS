import { buildSystemPrompt } from '@aios/agents';
import { json } from '@/server/http';
import { getRuntime } from '@/server/runtime';
import { guard } from '@/server/security';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Optional premium voice: mints a short-lived OpenAI Realtime client secret so the
 * browser can open a WebRTC session without ever seeing the API key. The session
 * gets one tool, `aios_command`, so every action still flows through the AIOS
 * grammar, policy gateway and approval cards.
 */
export async function GET(request: Request): Promise<Response> {
  const denied = guard(request);
  if (denied) return denied;
  return json({ configured: Boolean(process.env.OPENAI_API_KEY), model: process.env.AIOS_REALTIME_MODEL ?? 'gpt-realtime' });
}

export async function POST(request: Request): Promise<Response> {
  const denied = guard(request);
  if (denied) return denied;
  const key = process.env.OPENAI_API_KEY;
  if (!key) return json({ configured: false, error: 'Set OPENAI_API_KEY to enable Realtime voice.' }, 501);
  const aios = getRuntime();
  if (aios.gateway.killSwitch.engaged) return json({ configured: true, error: 'Kill switch engaged.' }, 423);
  const model = process.env.AIOS_REALTIME_MODEL ?? 'gpt-realtime';
  const instructions = `${buildSystemPrompt({ callsign: aios.config.callsign, owner: aios.config.owner })}\nFor anything about projects, status, reviews, tests, memory or deadlines, call aios_command with the owner's words and speak its "say" field. Never claim an action happened unless aios_command reported it.`;
  const response = await fetch('https://api.openai.com/v1/realtime/client_secrets', {
    method: 'POST',
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      expires_after: { anchor: 'created_at', seconds: 600 },
      session: {
        type: 'realtime',
        model,
        instructions,
        ...(process.env.AIOS_REALTIME_VOICE ? { audio: { output: { voice: process.env.AIOS_REALTIME_VOICE } } } : {}),
        tools: [
          {
            type: 'function',
            name: 'aios_command',
            description: 'Run an AIOS mission-control command (brief me, status on <project>, review changes, run tests, research <topic>, authorize, deny). Returns what J.A.R.V.I.S. should say.',
            parameters: { type: 'object', properties: { text: { type: 'string', description: "The owner's command, verbatim" } }, required: ['text'] },
          },
        ],
      },
    }),
    signal: AbortSignal.timeout(15_000),
  }).catch(() => null);
  if (!response?.ok) return json({ configured: true, error: `OpenAI Realtime returned ${response?.status ?? 'no response'}` }, 502);
  const body = (await response.json()) as { value?: string; expires_at?: number };
  if (!body.value) return json({ configured: true, error: 'No client secret in the response' }, 502);
  return json({ configured: true, model, clientSecret: body.value, expiresAt: body.expires_at ?? null });
}
