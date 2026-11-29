import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import { renderHook, act, waitFor } from '@testing-library/react';

const mockReorder = jest.fn<(...a: unknown[]) => Promise<number>>();
const mockUpdate = jest.fn<(...a: unknown[]) => Promise<any>>();
let mockList: any[] = [];
let mockRemote = true;

jest.mock('../lib/core/supabaseClient', () => ({ isSupabaseConfigured: true, supabase: {} }));
jest.mock('../config/demoMode', () => ({ isDemoMode: () => false }));
jest.mock('../services/dealTasksService', () => ({
  TASK_STATUSES: ['todo', 'in_progress', 'done'],
  tasksRemote: () => mockRemote,
  taskGateKey: (t: { dealId: string | null }) => t.dealId ?? 'none',
  listAllTasks: async () => mockList,
  seedDemoTasks: jest.fn(),
  createTask: jest.fn(), deleteTask: jest.fn(),
  updateTask: (...a: unknown[]) => mockUpdate(...a),
  reorderTasks: (...a: unknown[]) => mockReorder(...a),
}));
jest.mock('../services/userDirectoryService', () => ({ getCurrentDirectoryUser: async () => ({ id: 'u1', name: 'U' }) }));
jest.mock('../store/userDirectoryStore', () => ({ useUserDirectoryStore: Object.assign((sel: (s: any) => any) => sel({ users: [], load: jest.fn() }), { getState: () => ({ users: [] }) }) }));
jest.mock('../store/dealStore', () => ({ useDealStore: Object.assign((sel: (s: any) => any) => sel({ deals: { d: {} }, fetchDeals: jest.fn() }), { getState: () => ({ deals: { d: {} } }) }) }));
jest.mock('../hooks/usePermissions', () => ({ usePermissions: () => ({ allowed: () => true }) }));
const mockToast = jest.fn();
jest.mock('../store/dealRecordStore', () => ({ pushToast: (...a: unknown[]) => mockToast(...a) }));

import { useTasksData } from '../components/tasks/useTasksData';

const U = (n: number) => `55555555-5555-4555-8555-55555555555${n}`;
const t = (id: string, status: string, pos: number) => ({
  id, dealId: null, title: id, dueDate: null, notes: null, status, assigneeId: null, boardPosition: pos,
  createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', targets: [],
});
const byId = (list: any[], id: string) => list.find(x => x.id === id);

beforeEach(() => { mockReorder.mockReset(); mockUpdate.mockReset(); mockToast.mockReset(); mockRemote = true; });

async function load(tasks: any[]) {
  mockList = tasks;
  const hook = renderHook(() => useTasksData());
  await waitFor(() => expect(hook.result.current.tasks).toHaveLength(tasks.length));
  return hook;
}

describe('tasks board move (connected)', () => {
  it('a cross-column drop with room updates only the dragged task (never the other tasks in the column)', async () => {
    mockUpdate.mockResolvedValue({});
    const { result } = await load([t(U(1), 'todo', 1000), t(U(2), 'todo', 2000), t(U(3), 'done', 1000)]);
    await act(async () => { await result.current.move(U(1), 'done', 1); });
    expect(mockReorder).not.toHaveBeenCalled();
    expect(mockUpdate).toHaveBeenCalledTimes(1);
    expect(mockUpdate.mock.calls[0][1]).toBe(U(1));
    expect(mockUpdate.mock.calls[0][2]).toMatchObject({ status: 'done' });
    expect(byId(result.current.tasks, U(1))).toMatchObject({ status: 'done' });
    expect(byId(result.current.tasks, U(3))).toMatchObject({ status: 'done', boardPosition: 1000 });
  });

  it('a cross-column drop into a collided column is ONE reorder_tasks call', async () => {
    mockReorder.mockResolvedValue(3);
    const { result } = await load([t(U(1), 'todo', 1000), t(U(2), 'done', 0), t(U(3), 'done', 0)]);
    await act(async () => { await result.current.move(U(1), 'done', 1); });
    expect(mockReorder).toHaveBeenCalledTimes(1);
    expect(mockReorder.mock.calls[0][0]).toBe('done');
    expect(mockReorder.mock.calls[0][1]).toContain(U(1));
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it('a collided column is renumbered by one reorder_tasks call instead of N updates', async () => {
    mockReorder.mockResolvedValue(3);
    const { result } = await load([t(U(1), 'todo', 0), t(U(2), 'todo', 0), t(U(3), 'todo', 0)]);
    await act(async () => { await result.current.move(U(3), 'todo', 1); });
    expect(mockReorder).toHaveBeenCalledTimes(1);
    expect(mockReorder).toHaveBeenCalledWith('todo', [U(1), U(3), U(2)]);
    expect(mockUpdate).not.toHaveBeenCalled();
    expect(result.current.tasks.map(x => [x.id, x.boardPosition]).sort()).toEqual([[U(1), 1], [U(2), 3], [U(3), 2]]);
  });

  it('a plain reorder inside a column stays a single row update', async () => {
    mockUpdate.mockResolvedValue({});
    const { result } = await load([t(U(1), 'todo', 1000), t(U(2), 'todo', 2000), t(U(3), 'todo', 3000)]);
    await act(async () => { await result.current.move(U(3), 'todo', 1); });
    expect(mockReorder).not.toHaveBeenCalled();
    expect(mockUpdate).toHaveBeenCalledTimes(1);
  });

  it('rolls the optimistic move back and toasts when the atomic write fails', async () => {
    mockReorder.mockRejectedValue({ code: '42501', message: 'only 1 of 3 tasks can be reordered' });
    const { result } = await load([t(U(1), 'todo', 1000), t(U(3), 'done', 0), t(U(4), 'done', 0)]);
    await act(async () => { await result.current.move(U(1), 'done', 1); });
    expect(byId(result.current.tasks, U(1))).toMatchObject({ status: 'todo', boardPosition: 1000 });
    expect(byId(result.current.tasks, U(3))).toMatchObject({ status: 'done', boardPosition: 0 });
    expect(mockToast).toHaveBeenCalledWith('error', expect.any(String));
  });

  it('a drag in a filtered column ignores hidden tasks: full order [hidden, A, B], visible [A, B], A below B', async () => {
    mockUpdate.mockResolvedValue({});
    const { result } = await load([t(U(1), 'todo', 1000), t(U(2), 'todo', 2000), t(U(3), 'todo', 3000)]);
    await act(async () => { await result.current.move(U(2), 'todo', 1, [U(2), U(3)]); });
    expect(mockUpdate).toHaveBeenCalledTimes(1);
    const sent = mockUpdate.mock.calls[0][2] as { boardPosition: number };
    expect(sent.boardPosition).toBeGreaterThan(3000);
    const order = [...result.current.tasks].sort((a, b) => (a.boardPosition ?? 0) - (b.boardPosition ?? 0)).map(x => x.id);
    expect(order).toEqual([U(1), U(3), U(2)]);
  });
});
