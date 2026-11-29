import { describe, it, expect, beforeEach, jest } from '@jest/globals';

const inserts: Array<{ table: string; row: any }> = [];
jest.mock('../services/supabaseService', () => ({
  supabase: {
    from: (table: string) => ({
      insert: (row: any) => { inserts.push({ table, row }); return { select: () => ({ single: async () => ({ data: { id: 'new-1' }, error: null }) }) }; },
    }),
  },
}));

import { WorkflowExecutionEngine } from '../services/workflowExecutionEngine';

// tasks.status CHECK (migration 20260811000008): todo | in_progress | done
const TASK_STATUSES = ['todo', 'in_progress', 'done'];
const run = (action: any, recordId = 'deal-1') =>
  (WorkflowExecutionEngine.getInstance() as any).executeLightweightInsert(action, { workflowId: 'w1', context: { recordId, recordType: 'deal', inputData: {}, variables: {} }, variables: {}, steps: [], logs: [] });

describe('browser workflow engine: create_task', () => {
  beforeEach(() => { inserts.length = 0; });

  it('inserts status "todo" (the strict tasks CHECK rejects "open")', async () => {
    const r = await run({ type: 'create_task', name: 'Follow up', config: { fields: { title: 'Call {{x}}', dueInDays: 2 } } });
    expect(r.success).toBe(true);
    expect(inserts).toHaveLength(1);
    expect(inserts[0].table).toBe('tasks');
    expect(inserts[0].row.status).toBe('todo');
    expect(TASK_STATUSES).toContain(inserts[0].row.status);
    expect(inserts[0].row).toMatchObject({ deal_id: 'deal-1', created_by_agent: true });
  });

  it('never produces a legacy task status', async () => {
    await run({ type: 'create_task', config: {} });
    expect(['open', 'pending', 'completed', 'closed']).not.toContain(inserts[0].row.status);
  });
});
