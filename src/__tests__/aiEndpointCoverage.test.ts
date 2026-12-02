/** @jest-environment node */
jest.mock('openai', () => ({ __esModule: true, default: class {} }));
jest.mock('@supabase/supabase-js', () => ({ createClient: jest.fn() }));
jest.mock('../lib/core/supabaseClient', () => ({ supabase: { auth: { getSession: async () => ({ data: { session: null } }) } } }));
jest.mock('../config/demoMode', () => ({ isDemoMode: () => false }));
process.env.OPENAI_API_KEY = 'test';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { TASKS } = require('../../netlify/functions/ai-gateway');
import { getOpenAIFunctionService } from '../services/openaiFunctionCallingService';
import { getAIFunctionOrchestrator } from '../services/aiFunctionOrchestrator';

/** Strict Structured Outputs: every object closes additionalProperties and lists every property in `required`. */
const strictViolations = (schema: any, path = '$'): string[] => {
  const out: string[] = [];
  if (!schema || typeof schema !== 'object') return out;
  if (schema.type === 'object' || schema.properties) {
    if (schema.additionalProperties !== false) out.push(`${path}: additionalProperties must be false`);
    const keys = Object.keys(schema.properties ?? {});
    const req: string[] = schema.required ?? [];
    keys.filter((k) => !req.includes(k)).forEach((k) => out.push(`${path}.${k}: not in required`));
    keys.forEach((k) => out.push(...strictViolations(schema.properties[k], `${path}.${k}`)));
  }
  if (schema.items) out.push(...strictViolations(schema.items, `${path}[]`));
  return out;
};

describe('AI endpoint coverage', () => {
  it('has a gateway task for each new feature endpoint', () => {
    for (const t of ['email_sentiment', 'email_summary', 'agent_chat', 'deal_predict', 'deal_strategy', 'call_script', 'deal_health', 'meeting_prep', 'view_insights', 'thread_summary']) {
      expect(TASKS[t]).toBeDefined();
    }
  });

  it('every schema-backed task is valid for strict structured outputs', () => {
    for (const [name, def] of Object.entries<any>(TASKS)) {
      if (def.schema) expect({ name, v: strictViolations(def.schema.schema) }).toEqual({ name, v: [] });
    }
  });

  it('every function the model may call is registered in the orchestrator', async () => {
    const orch: any = getAIFunctionOrchestrator();
    for (const name of getOpenAIFunctionService().getAvailableFunctions()) {
      const r = await orch.executeFunction(name, {}, { userId: `cov-${name}`, timestamp: Date.now() });
      expect(r.error || '').not.toMatch(/not found/i);
    }
    const r = await orch.executeFunction('generate_agent_response', {}, { userId: 'cov-agent', timestamp: Date.now() });
    expect(r.error || '').not.toMatch(/not found/i);
  });
});
