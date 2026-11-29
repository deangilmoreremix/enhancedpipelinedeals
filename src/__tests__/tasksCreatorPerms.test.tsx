import { describe, it, expect, jest } from '@jest/globals';
import { renderHook, waitFor } from '@testing-library/react';

jest.mock('../lib/core/supabaseClient', () => ({ isSupabaseConfigured: true, supabase: {} }));
jest.mock('../config/demoMode', () => ({ isDemoMode: () => false }));
let mockList: any[] = [];
jest.mock('../services/dealTasksService', () => ({
  TASK_STATUSES: ['todo', 'in_progress', 'done'],
  tasksRemote: () => true,
  taskGateKey: (t: { dealId: string | null }) => t.dealId ?? 'none',
  listAllTasks: async () => mockList,
  seedDemoTasks: jest.fn(), createTask: jest.fn(), deleteTask: jest.fn(), updateTask: jest.fn(), reorderTasks: jest.fn(),
}));
jest.mock('../services/userDirectoryService', () => ({ getCurrentDirectoryUser: async () => ({ id: 'me', name: 'Me' }) }));
jest.mock('../store/userDirectoryStore', () => ({ useUserDirectoryStore: Object.assign((sel: (s: any) => any) => sel({ users: [], load: jest.fn() }), { getState: () => ({ users: [] }) }) }));
jest.mock('../store/dealStore', () => ({ useDealStore: Object.assign((sel: (s: any) => any) => sel({ deals: {}, fetchDeals: jest.fn() }), { getState: () => ({ deals: {} }) }) }));
jest.mock('../store/dealRecordStore', () => ({ pushToast: jest.fn() }));
// real ownership semantics: a member may edit/delete only own records (owner / assignee / creator)
import type { PermissionRecord } from '../services/permissionService';
jest.mock('../hooks/usePermissions', () => {
  const ctx = { demo: false, rlsMode: 'workspace' as const, user: { id: 'me', role: 'member' as const } };
  const actual = jest.requireActual('../services/permissionService') as typeof import('../services/permissionService');
  return { usePermissions: () => ({ allowed: (a: any, k: any, r?: PermissionRecord) => actual.can(ctx, a, k, r).allowed }) };
});

import { useTasksData } from '../components/tasks/useTasksData';

const task = (over: Record<string, unknown>) => ({
  id: 't', dealId: null, title: 't', dueDate: null, notes: null, status: 'todo', assigneeId: null, userId: null,
  boardPosition: 1, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', targets: [], ...over,
});

describe('tasks: creator can edit and delete a standalone task', () => {
  it('creator (user_id) is allowed; a stranger is not; the assignee still is', async () => {
    mockList = [task({ id: 'mine', userId: 'me' }), task({ id: 'other', userId: 'someone' }), task({ id: 'assigned', assigneeId: 'me', userId: 'someone' })];
    const { result } = renderHook(() => useTasksData());
    await waitFor(() => expect(result.current.tasks).toHaveLength(3));
    const get = (id: string) => result.current.tasks.find(x => x.id === id)!;
    expect(result.current.canEdit(get('mine'))).toBe(true);
    expect(result.current.canDelete(get('mine'))).toBe(true);
    expect(result.current.canEdit(get('other'))).toBe(false);
    expect(result.current.canDelete(get('other'))).toBe(false);
    expect(result.current.canEdit(get('assigned'))).toBe(true);
    // the DELETE policy allows the creator, a deal editor or an admin, not the assignee: do not offer Delete to the assignee
    expect(result.current.canDelete(get('assigned'))).toBe(false);
  });
});
