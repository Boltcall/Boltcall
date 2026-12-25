import { beforeEach, describe, expect, it, vi } from 'vitest';

const create = vi.hoisted(() => vi.fn());
const deployment = vi.hoisted(() => ({ name: 'gpt-5.4-mini' }));

vi.mock('openai', () => {
  class FakeClient {
    chat = { completions: { create } };
  }
  return { default: FakeClient, AzureOpenAI: FakeClient };
});
vi.mock('retell-sdk', () => ({ default: class {} }));
vi.mock('../_shared/public-config', () => ({ publicEnv: () => 'https://azure.test' }));
vi.mock('../_shared/notify', () => ({ notifyError: vi.fn() }));
vi.mock('../_shared/azure-ai', () => ({
  chatCompletion: vi.fn(),
  getAzureDeployment: () => deployment.name,
}));
vi.mock('../_shared/user-auth', () => ({
  requireMatchingUser: vi.fn(async () => ({ ok: true, userId: 'user-1' })),
}));
vi.mock('../_shared/token-utils', () => ({
  TOKEN_COSTS: { ai_chat_message: 1 },
  deductTokens: vi.fn(async () => ({ success: true })),
  // getBusinessContext tolerates a failing lookup and returns a bare context.
  getServiceSupabase: () => ({ from: () => { throw new Error('no db in this test'); } }),
}));

import { testHandler as handler } from '../ai-assistant';

const ask = () =>
  handler(
    {
      httpMethod: 'POST',
      headers: {},
      body: JSON.stringify({ userId: 'user-1', messages: [{ role: 'user', content: 'Hi' }] }),
    } as any,
    {} as any,
    undefined as any,
  ) as Promise<{ statusCode: number; body: string }>;

describe('ai-assistant token cap', () => {
  beforeEach(() => {
    process.env.AZURE_OPENAI_FOUNDRY_KEY = 'test-key';
    // Same behaviour as Azure: GPT-5 rejects max_tokens.
    create.mockReset().mockImplementation(async (args: Record<string, unknown>) => {
      if (String(args.model).startsWith('gpt-5') && 'max_tokens' in args) {
        throw new Error("Unsupported parameter: 'max_tokens'");
      }
      return { choices: [{ finish_reason: 'stop', message: { content: 'Hello' } }] };
    });
  });

  it('answers on a GPT-5 deployment', async () => {
    deployment.name = 'gpt-5.4-mini';
    const res = await ask();
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body).reply).toBe('Hello');
    expect(create.mock.calls[0][0]).toHaveProperty('max_completion_tokens');
  });

  it('keeps max_tokens for the legacy gpt-4o deployment', async () => {
    deployment.name = 'gpt-4o-mini';
    expect((await ask()).statusCode).toBe(200);
    expect(create.mock.calls[0][0]).toHaveProperty('max_tokens');
  });
});
