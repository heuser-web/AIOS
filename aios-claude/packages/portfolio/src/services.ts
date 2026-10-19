import type { ServiceConfig, ServiceHealth } from './schemas';

/** Read-only GET with a short timeout. Never sends credentials. */
export async function checkService(service: ServiceConfig, timeoutMs = 1_500): Promise<ServiceHealth> {
  const started = performance.now();
  const base = {
    id: service.id,
    name: service.name,
    url: service.url,
    alertOnDown: service.alertOnDown,
    ...(service.project ? { project: service.project } : {}),
  };
  try {
    const response = await fetch(service.url, { signal: AbortSignal.timeout(timeoutMs), headers: { accept: 'application/json' }, cache: 'no-store' });
    const latencyMs = Math.round(performance.now() - started);
    let detail: string | undefined;
    if (service.kind === 'ollama' && response.ok) {
      const body = (await response.json().catch(() => null)) as { models?: Array<{ name?: string }> } | null;
      const models = body?.models?.length ?? 0;
      detail = `${models} model${models === 1 ? '' : 's'} installed`;
    } else {
      await response.arrayBuffer().catch(() => undefined);
    }
    return { ...base, ok: response.ok, httpStatus: response.status, latencyMs, ...(detail ? { detail } : {}), checkedAt: Date.now() };
  } catch (error) {
    const reason = error instanceof Error && error.name === 'TimeoutError' ? 'timed out' : 'not answering';
    return { ...base, ok: false, httpStatus: null, latencyMs: null, detail: reason, checkedAt: Date.now() };
  }
}

export interface OllamaModel {
  name: string;
  parameterSize?: string;
  capabilities: string[];
}

export async function listOllamaModels(host: string, timeoutMs = 1_500): Promise<OllamaModel[] | null> {
  try {
    const response = await fetch(`${host.replace(/\/$/, '')}/api/tags`, { signal: AbortSignal.timeout(timeoutMs), cache: 'no-store' });
    if (!response.ok) return null;
    const body = (await response.json()) as { models?: Array<{ name?: string; capabilities?: string[]; details?: { parameter_size?: string } }> };
    return (body.models ?? []).flatMap((m) =>
      m.name ? [{ name: m.name, capabilities: m.capabilities ?? [], ...(m.details?.parameter_size ? { parameterSize: m.details.parameter_size } : {}) }] : [],
    );
  } catch {
    return null;
  }
}
