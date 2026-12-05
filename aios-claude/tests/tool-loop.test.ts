import type Anthropic from '@anthropic-ai/sdk';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AnthropicProvider, ModelRouter, OllamaProvider, type ModelToolset, type ToolSpec } from '@aios/agents';
import { SessionBudget } from '@aios/policies';

const TOOLS: ToolSpec[] = [{ name: 'get_sales', description: 'CRM numbers. Call for sales questions.', parameters: { type: 'object', properties: {}, additionalProperties: false } }];

type Params = Anthropic.Beta.MessageCreateParams;

/** A stand-in for the SDK client: each stream() returns the next scripted message. */
function fakeClient(script: Array<Partial<Anthropic.Beta.BetaMessage>>): { client: Anthropic; calls: Params[] } {
  const calls: Params[] = [];
  const client = {
    beta: {
      messages: {
        stream: (params: Params) => {
          // Snapshot: the provider keeps appending to the same messages array.
          calls.push(JSON.parse(JSON.stringify(params)) as Params);
          const next = script.shift();
          if (!next) throw new Error('unexpected extra round');
          const message = { id: 'msg', type: 'message', role: 'assistant', model: 'claude-opus-5-5', stop_sequence: null, ...next } as Anthropic.Beta.BetaMessage;
          return {
            on: (event: string, cb: (delta: string) => void) => {
              if (event === 'text') for (const block of message.content) if (block.type === 'text') cb(block.text);
            },
            finalMessage: async () => message,
          };
        },
      },
    },
  } as unknown as Anthropic;
  return { client, calls };
}

const usage = (input: number, output: number) => ({ input_tokens: input, output_tokens: output }) as Anthropic.Beta.BetaUsage;

describe('Claude tool loop', () => {
  it('runs the tools, returns every result in one user turn, and keeps the assistant turn unchanged', async () => {
    const { client, calls } = fakeClient([
      {
        content: [
          { type: 'thinking', thinking: '', signature: 'sig-1' } as Anthropic.Beta.BetaThinkingBlock,
          { type: 'text', text: 'Checking the CRM.', citations: null } as Anthropic.Beta.BetaTextBlock,
          { type: 'tool_use', id: 'toolu_1', name: 'get_sales', input: {} } as Anthropic.Beta.BetaToolUseBlock,
        ],
        stop_reason: 'tool_use',
        usage: usage(1_000, 60),
      },
      { content: [{ type: 'text', text: 'Zero of twenty. Book three calls today.', citations: null } as Anthropic.Beta.BetaTextBlock], stop_reason: 'end_turn', usage: usage(1_200, 40) },
    ]);
    const provider = new AnthropicProvider('k', client);
    const ran: string[] = [];
    const tokens: string[] = [];
    const result = await provider.chatWithTools({
      model: 'claude-opus-5-5', maxTokens: 4_000, maxRounds: 4,
      messages: [{ role: 'system', content: 'You are J.A.R.V.I.S.' }, { role: 'user', content: 'How are sales?' }],
      tools: TOOLS,
      runTool: async (name) => {
        ran.push(name);
        return { content: 'Conversations 0/20' };
      },
      onToken: (t) => tokens.push(t),
    });
    expect(result).toMatchObject({ text: 'Zero of twenty. Book three calls today.', rounds: 2, inputTokens: 2_200, outputTokens: 100 });
    expect(result.toolCalls.map((c) => c.name)).toEqual(['get_sales']);
    expect(ran).toEqual(['get_sales']);
    expect(tokens.join('')).toContain('Checking the CRM.');
    const [first, second] = calls;
    expect(first?.tool_choice).toEqual({ type: 'auto' });
    expect(first?.system).toBe('You are J.A.R.V.I.S.');
    expect((first?.tools?.[0] as Anthropic.Beta.BetaTool).eager_input_streaming).toBe(true);
    expect(first?.cache_control).toEqual({ type: 'ephemeral' });
    // Thinking block and tool_use passed back exactly as received, then one user turn of results.
    const assistant = second?.messages[1];
    expect(assistant?.role).toBe('assistant');
    expect((assistant?.content as Anthropic.Beta.BetaContentBlockParam[])[0]).toMatchObject({ type: 'thinking', signature: 'sig-1' });
    expect(second?.messages[2]).toEqual({ role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'Conversations 0/20' }] });
  });

  it('marks a failed tool as an error result and lets the model recover', async () => {
    const { client, calls } = fakeClient([
      { content: [{ type: 'tool_use', id: 'toolu_9', name: 'get_sales', input: {} } as Anthropic.Beta.BetaToolUseBlock], stop_reason: 'tool_use', usage: usage(10, 5) },
      { content: [{ type: 'text', text: 'The CRM link is down.', citations: null } as Anthropic.Beta.BetaTextBlock], stop_reason: 'end_turn', usage: usage(10, 5) },
    ]);
    const result = await new AnthropicProvider('k', client).chatWithTools({
      model: 'claude-opus-5-5', maxTokens: 4_000, maxRounds: 3, messages: [{ role: 'user', content: 'Sales?' }], tools: TOOLS,
      runTool: async () => {
        throw new Error('sales link timed out');
      },
    });
    expect(result.text).toBe('The CRM link is down.');
    expect(result.toolCalls[0]?.ok).toBe(false);
    expect(calls[1]?.messages[2]).toEqual({ role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_9', content: 'sales link timed out', is_error: true }] });
  });

  it('never runs tools from a refused turn', async () => {
    const { client } = fakeClient([{ content: [{ type: 'tool_use', id: 't', name: 'get_sales', input: {} } as Anthropic.Beta.BetaToolUseBlock], stop_reason: 'refusal', usage: usage(1, 1) }]);
    const ran: string[] = [];
    await expect(new AnthropicProvider('k', client).chatWithTools({
      model: 'claude-opus-5-5', maxTokens: 4_000, maxRounds: 3, messages: [{ role: 'user', content: 'x' }], tools: TOOLS,
      runTool: async (name) => {
        ran.push(name);
        return { content: '' };
      },
    })).rejects.toThrow(/declined/);
    expect(ran).toEqual([]);
  });
});

describe('router budget for tool loops', () => {
  const env = { AIOS_CLOUD_PROVIDER: 'anthropic', ANTHROPIC_API_KEY: 'test-key' };
  const toolset: ModelToolset = { specs: TOOLS, run: async () => ({ content: 'Conversations 0/20' }) };
  const question = [{ role: 'system' as const, content: 'You are J.A.R.V.I.S.' }, { role: 'user' as const, content: 'How are sales trending?' }];

  it('makes the first round the last when the budget cannot cover two', async () => {
    const { client, calls } = fakeClient([{ content: [{ type: 'text', text: 'Zero of twenty.', citations: null } as Anthropic.Beta.BetaTextBlock], stop_reason: 'end_turn', usage: usage(500, 30) }]);
    const router = new ModelRouter({ ollamaHost: 'http://127.0.0.1:9', env, budget: new SessionBudget(0.15), cloudProvider: new AnthropicProvider('k', client) });
    const result = await router.completeWithTools('reason', question, toolset);
    expect(result?.text).toBe('Zero of twenty.');
    expect(calls[0]?.tool_choice).toEqual({ type: 'none' });
    expect(calls[0]?.max_tokens).toBeGreaterThanOrEqual(4_000); // room for thinking
    expect(result?.usd).toBeCloseTo((500 * 4 + 30 * 20) / 1_000_000, 8);
  });

  it('lets a funded loop call tools, and settles what each round really cost', async () => {
    const { client, calls } = fakeClient([
      { content: [{ type: 'tool_use', id: 't1', name: 'get_sales', input: {} } as Anthropic.Beta.BetaToolUseBlock], stop_reason: 'tool_use', usage: usage(800, 40) },
      { content: [{ type: 'text', text: 'Zero of twenty, ten days left.', citations: null } as Anthropic.Beta.BetaTextBlock], stop_reason: 'end_turn', usage: usage(900, 50) },
    ]);
    const budget = new SessionBudget(2);
    const router = new ModelRouter({ ollamaHost: 'http://127.0.0.1:9', env, budget, cloudProvider: new AnthropicProvider('k', client) });
    const result = await router.completeWithTools('reason', question, toolset);
    expect(calls[0]?.tool_choice).toEqual({ type: 'auto' });
    expect(result?.toolCalls).toHaveLength(1);
    expect(result?.route.reason).toMatch(/1 lookup/);
    expect(budget.snapshot().reservedUsd).toBe(0);
    expect(budget.snapshot().spentUsd).toBeCloseTo((1_700 * 4 + 90 * 20) / 1_000_000, 6);
  });

  it('answers nothing rather than overspend when the budget is gone and no local model runs', async () => {
    const { client, calls } = fakeClient([]);
    const router = new ModelRouter({ ollamaHost: 'http://127.0.0.1:9', env, budget: new SessionBudget(0.01), cloudProvider: new AnthropicProvider('k', client) });
    expect(await router.completeWithTools('reason', question, toolset)).toBeNull();
    expect(calls).toHaveLength(0);
    expect((await router.status()).lastRoute?.reason).toMatch(/budget/);
  });
});

describe('Ollama tool loop', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('feeds tool results back as tool messages and drops the tools on the last round', async () => {
    const bodies: Array<Record<string, unknown>> = [];
    const replies = [
      [{ message: { content: '', tool_calls: [{ function: { name: 'get_sales', arguments: {} } }] }, done: false }, { done: true, prompt_eval_count: 300, eval_count: 9, model: 'gemma4-aios:latest' }],
      [{ message: { content: 'Zero of twenty.' }, done: false }, { done: true, prompt_eval_count: 340, eval_count: 6, model: 'gemma4-aios:latest' }],
    ];
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)) as Record<string, unknown>);
      const lines = (replies.shift() ?? []).map((l) => JSON.stringify(l)).join('\n');
      return new Response(`${lines}\n`, { status: 200 });
    });
    const result = await new OllamaProvider('http://ollama').chatWithTools({
      model: 'gemma4-aios:latest', maxTokens: 300, maxRounds: 2,
      messages: [{ role: 'system', content: 'sys' }, { role: 'user', content: 'Sales?' }],
      tools: TOOLS,
      runTool: async () => ({ content: 'Conversations 0/20' }),
    });
    expect(result).toMatchObject({ text: 'Zero of twenty.', rounds: 2, inputTokens: 640, outputTokens: 15 });
    expect((bodies[0]?.tools as unknown[]).length).toBe(1);
    expect(bodies[1]?.tools).toBeUndefined(); // the final round must answer in words
    const messages = bodies[1]?.messages as Array<Record<string, unknown>>;
    expect(messages[2]).toMatchObject({ role: 'assistant', tool_calls: [{ function: { name: 'get_sales' } }] });
    expect(messages[3]).toEqual({ role: 'tool', content: 'Conversations 0/20', tool_name: 'get_sales' });
  });
});
