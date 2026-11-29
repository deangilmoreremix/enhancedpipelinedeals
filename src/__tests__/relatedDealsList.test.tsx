import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { Deal } from '../types';

jest.mock('../store/dealStore', () => ({
  useDealStore: (sel: (s: unknown) => unknown) => sel({ stages: [{ key: 'qualification', name: 'Qualification', visible: true }], createDeal: jest.fn() }),
}));
jest.mock('../store/dealRecordStore', () => ({ pushToast: jest.fn() }));

import { RelatedDealsList } from '../components/contacts/RelatedDeals';

const mk = (o: Partial<Deal>) => ({ title: 'T', company: 'Acme', stage: 'qualification', value: 1, ...o } as Deal);

describe('RelatedDealsList', () => {
  it('skips deals without an id and emits no missing-key warning', () => {
    const err = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    render(
      <MemoryRouter>
        <RelatedDealsList deals={[mk({ id: 'd1', title: 'Good deal' }), mk({ id: undefined, title: 'Ghost deal' })]} />
      </MemoryRouter>,
    );
    expect(screen.getByText('Good deal')).toBeInTheDocument();
    expect(screen.queryByText('Ghost deal')).toBeNull();
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
    expect(err.mock.calls.some(c => String(c[0]).includes('unique "key"'))).toBe(false);
    err.mockRestore();
  });

  it('shows the empty text when only id-less deals exist', () => {
    render(<MemoryRouter><RelatedDealsList deals={[mk({ id: undefined })]} emptyText="Nothing here" /></MemoryRouter>);
    expect(screen.getByText('Nothing here')).toBeInTheDocument();
  });
});
