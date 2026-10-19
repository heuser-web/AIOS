import { MemorySearchRequestSchema, toHitData } from '@aios/agents';
import { MEMORY_TIERS, type MemoryTier } from '@aios/memory';
import { json, parseBody } from '@/server/http';
import { getRuntime } from '@/server/runtime';
import { guard } from '@/server/security';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Browse a tier: /api/memory?tier=semantic&limit=40 */
export async function GET(request: Request): Promise<Response> {
  const denied = guard(request);
  if (denied) return denied;
  const params = new URL(request.url).searchParams;
  const tier = params.get('tier');
  const limit = Math.min(200, Math.max(1, Number(params.get('limit') ?? 40) || 40));
  const memory = getRuntime().memory;
  const valid = tier && (MEMORY_TIERS as readonly string[]).includes(tier) ? (tier as MemoryTier) : undefined;
  const records = memory.list({ ...(valid ? { tier: valid } : {}), limit });
  return json({
    counts: memory.counts(),
    embedder: memory.embedderId,
    records: records.map((record) => toHitData({ record, score: 0, relevance: 0, ranks: { keyword: null, vector: null } })),
  });
}

/** Hybrid search (BM25 + vector, RRF) without starting a run. */
export async function POST(request: Request): Promise<Response> {
  const denied = guard(request);
  if (denied) return denied;
  const body = await parseBody(request, MemorySearchRequestSchema);
  if (!body.ok) return body.response;
  const memory = getRuntime().memory;
  const hits = await memory.searchAsync(body.data.query, {
    limit: body.data.limit ?? 10,
    ...(body.data.tiers ? { tiers: body.data.tiers } : {}),
    ...(body.data.project ? { project: body.data.project } : {}),
  });
  return json({ query: body.data.query, embedder: `BM25 + ${memory.embedderId} · RRF k=60`, hits: hits.map(toHitData) });
}
