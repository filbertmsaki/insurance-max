import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { authorizationApi } from '@/modules/shared/auth/api/authorization';
import { useAuthStore } from '@/modules/shared/auth/store/auth.store';
import { SessionGate } from '../SessionGate';

vi.mock('@/modules/shared/auth/api/authorization', () => ({
  authorizationApi: { getContext: vi.fn() },
}));

afterEach(() => {
  vi.resetAllMocks();
  useAuthStore.getState().logout();
});

it('keeps protected content hidden until the server confirms the session', async () => {
  useAuthStore.setState({ accessToken: 'token' });
  let resolve!: (value: never) => void;
  vi.mocked(authorizationApi.getContext).mockReturnValue(new Promise((done) => { resolve = done; }));
  render(<MemoryRouter initialEntries={['/protected']}><Routes><Route element={<SessionGate />}><Route path="/protected" element={<div>Private data</div>} /></Route></Routes></MemoryRouter>);
  expect(screen.queryByText('Private data')).not.toBeInTheDocument();
  resolve({ scope: 'company', roles: [], permissions: [], assignedBranchIds: [] } as never);
  expect(await screen.findByText('Private data')).toBeInTheDocument();
});

it('keeps content hidden after a failed check and allows retry', async () => {
  useAuthStore.setState({ accessToken: 'token' });
  vi.mocked(authorizationApi.getContext).mockRejectedValueOnce(new Error('unavailable')).mockResolvedValueOnce({ scope: 'company', roles: [], permissions: [], assignedBranchIds: [] } as never);
  render(<MemoryRouter initialEntries={['/protected']}><Routes><Route element={<SessionGate />}><Route path="/protected" element={<div>Private data</div>} /></Route></Routes></MemoryRouter>);
  expect(await screen.findByRole('alert')).toBeInTheDocument();
  expect(screen.queryByText('Private data')).not.toBeInTheDocument();
  fireEvent.click(screen.getByText('Retry'));
  expect(await screen.findByText('Private data')).toBeInTheDocument();
});
