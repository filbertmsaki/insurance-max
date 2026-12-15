import { act, render, screen, fireEvent } from '@testing-library/react';
import { Link, MemoryRouter, Outlet, Route, Routes } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { authorizationApi } from '@/modules/shared/auth/api/authorization';
import { useAuthStore } from '@/modules/shared/auth/store/auth.store';
import { SessionGate } from '../SessionGate';

vi.mock('@/modules/shared/auth/api/authorization', () => ({
  authorizationApi: { getContext: vi.fn() },
}));

const context = {
  scope: 'company',
  roles: [],
  permissions: [],
  assignedBranchIds: [],
} as never;

afterEach(() => {
  vi.resetAllMocks();
  useAuthStore.getState().logout();
});

function Shell() {
  return (
    <div>
      <nav>Sidebar</nav>
      <Link to="/second">Go to second</Link>
      <Outlet />
    </div>
  );
}

function renderGate() {
  return render(
    <MemoryRouter initialEntries={['/protected']}>
      <Routes>
        <Route element={<SessionGate />}>
          <Route element={<Shell />}>
            <Route path="/protected" element={<div>Private data</div>} />
            <Route path="/second" element={<div>Second page</div>} />
          </Route>
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

it('keeps protected content hidden until the server confirms the session', async () => {
  useAuthStore.setState({ accessToken: 'token' });
  let resolve!: (value: never) => void;
  vi.mocked(authorizationApi.getContext).mockReturnValue(
    new Promise((done) => {
      resolve = done;
    }),
  );
  renderGate();
  expect(screen.getByText('Loading…')).toBeInTheDocument();
  expect(screen.queryByText('Private data')).not.toBeInTheDocument();
  resolve(context);
  expect(await screen.findByText('Private data')).toBeInTheDocument();
});

it('keeps content hidden after a failed first check and allows retry', async () => {
  useAuthStore.setState({ accessToken: 'token' });
  vi.mocked(authorizationApi.getContext)
    .mockRejectedValueOnce(new Error('unavailable'))
    .mockResolvedValueOnce(context);
  renderGate();
  expect(await screen.findByRole('alert')).toBeInTheDocument();
  expect(screen.queryByText('Private data')).not.toBeInTheDocument();
  fireEvent.click(screen.getByText('Retry'));
  expect(await screen.findByText('Private data')).toBeInTheDocument();
});

it('keeps the layout visible and re-checks in the background when changing pages', async () => {
  useAuthStore.setState({ accessToken: 'token' });
  vi.mocked(authorizationApi.getContext).mockResolvedValueOnce(context);
  renderGate();
  expect(await screen.findByText('Private data')).toBeInTheDocument();

  let resolve!: (value: never) => void;
  vi.mocked(authorizationApi.getContext).mockReturnValue(
    new Promise((done) => {
      resolve = done;
    }),
  );
  fireEvent.click(screen.getByText('Go to second'));

  expect(screen.getByText('Sidebar')).toBeInTheDocument();
  expect(screen.getByText('Second page')).toBeInTheDocument();
  expect(screen.getByRole('progressbar')).toBeInTheDocument();
  expect(screen.queryByText('Loading…')).not.toBeInTheDocument();

  await act(async () => {
    resolve(context);
  });
  expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
  expect(authorizationApi.getContext).toHaveBeenCalledTimes(2);
});

it('shows a retry banner without hiding the page when a background check fails', async () => {
  useAuthStore.setState({ accessToken: 'token' });
  vi.mocked(authorizationApi.getContext)
    .mockResolvedValueOnce(context)
    .mockRejectedValueOnce(new Error('unavailable'))
    .mockResolvedValueOnce(context);
  renderGate();
  expect(await screen.findByText('Private data')).toBeInTheDocument();

  fireEvent.click(screen.getByText('Go to second'));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Connection problem',
  );
  expect(screen.getByText('Second page')).toBeInTheDocument();

  fireEvent.click(screen.getByText('Retry'));
  await act(async () => {});
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  expect(screen.getByText('Second page')).toBeInTheDocument();
});

it('does not re-check or show the loader when the access token is refreshed', async () => {
  useAuthStore.setState({ accessToken: 'token' });
  vi.mocked(authorizationApi.getContext).mockResolvedValue(context);
  renderGate();
  expect(await screen.findByText('Private data')).toBeInTheDocument();

  act(() => {
    useAuthStore.setState({ accessToken: 'refreshed-token' });
  });
  expect(screen.getByText('Private data')).toBeInTheDocument();
  expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
  expect(authorizationApi.getContext).toHaveBeenCalledTimes(1);
});

it('requires confirmation again when the company or organization session switches', async () => {
  useAuthStore.setState({ accessToken: 'first-company' });
  vi.mocked(authorizationApi.getContext).mockResolvedValueOnce(context);
  renderGate();
  expect(await screen.findByText('Private data')).toBeInTheDocument();

  let confirm!: (value: never) => void;
  vi.mocked(authorizationApi.getContext).mockReturnValueOnce(
    new Promise((resolve) => {
      confirm = resolve;
    }),
  );
  act(() => {
    useAuthStore.setState((state) => ({
      accessToken: 'second-company',
      sessionRevision: state.sessionRevision + 1,
    }));
  });
  expect(screen.queryByText('Private data')).not.toBeInTheDocument();
  await act(async () => confirm(context));
  expect(await screen.findByText('Private data')).toBeInTheDocument();
});
