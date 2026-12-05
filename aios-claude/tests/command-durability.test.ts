import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ flush: vi.fn(), run: vi.fn() }));
vi.mock('@/server/security', () => ({ guard: () => null, actorOf: () => 'roman' }));
vi.mock('@/server/runtime', () => ({ readyRuntime: async () => ({ orchestratorFor: () => ({ run: mocks.run }) }) }));
vi.mock('@/server/state-sync', () => ({ flushStateSync: mocks.flush }));
import { POST } from '@/app/api/jarvis/command/route';

describe('Jarvis durable confirmation', () => {
  beforeEach(() => {
    mocks.flush.mockReset();
    mocks.run.mockReset();
    mocks.run.mockImplementation(async (_body, emit) => {
      emit({ type: 'say', runId: 'run_1', text: 'Noted and shared.' });
      emit({ type: 'done', runId: 'run_1', ok: true, durationMs: 10 });
    });
  });
  const request = () => new Request('http://localhost/api/jarvis/command', { method: 'POST', body: JSON.stringify({ text: 'Remember that pilot kickoff is Thursday', source: 'text' }) });
  it('does not deliver a successful spoken confirmation if storage fails', async () => {
    mocks.flush.mockRejectedValue(new Error('Storage unavailable'));
    const body = await (await POST(request())).text();
    expect(body).not.toContain('Noted and shared');
    const events = body.trim().split('\n').map((line) => JSON.parse(line));
    expect(events).toContainEqual(expect.objectContaining({ type: 'done', runId: 'run_1', ok: false }));
    expect(events).toContainEqual(expect.objectContaining({ type: 'error', runId: 'run_1', recoverable: true }));
    expect(body).not.toContain('Storage unavailable');
  });
  it('delivers the response and completion after the write is confirmed', async () => {
    mocks.flush.mockResolvedValue(undefined);
    const body = await (await POST(request())).text();
    expect(mocks.flush).toHaveBeenCalledOnce();
    expect(body).toContain('Noted and shared');
    expect(body).toContain('"type":"done"');
  });
});
