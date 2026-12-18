import { afterEach, describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { PageHeader, type PageHeaderProps } from '../PageHeader';
import { BreadcrumbContext, type Crumb } from '@/components/layout/breadcrumbs';
import { appBarStore } from '@/components/layout/app-bar/appBarStore';

function Where() {
  return <p data-testid="where">{useLocation().pathname}</p>;
}

function renderHeader(
  props: Partial<PageHeaderProps>,
  {
    entries = ['/detail'],
    shellTrail = null,
  }: { entries?: string[]; shellTrail?: Crumb[] | null } = {},
) {
  return render(
    <MemoryRouter initialEntries={entries} initialIndex={entries.length - 1}>
      <BreadcrumbContext.Provider value={shellTrail}>
        <Routes>
          <Route
            path="/detail"
            element={<PageHeader title="POL-001" {...props} />}
          />
          <Route path="*" element={null} />
        </Routes>
        <Where />
      </BreadcrumbContext.Provider>
    </MemoryRouter>,
  );
}

afterEach(() => {
  window.history.replaceState(null, '');
});

describe('PageHeader', () => {
  it('goes to the given page when there is no earlier page', () => {
    renderHeader({ back: '/policies' });
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByTestId('where')).toHaveTextContent('/policies');
  });

  it('goes back to the previous page when there is one', () => {
    window.history.replaceState({ idx: 1 }, '');
    renderHeader({ back: '/policies' }, { entries: ['/search', '/detail'] });
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByTestId('where')).toHaveTextContent('/search');
  });

  it('falls back to the parent page from the breadcrumb trail', () => {
    renderHeader(
      {},
      {
        shellTrail: [
          { label: 'Policies', to: '/policies' },
          { label: 'Details' },
        ],
      },
    );
    expect(appBarStore.get().config).toMatchObject({
      variant: 'inner',
      title: 'POL-001',
    });
    // The phone app bar's back arrow does the same as the page's.
    act(() => appBarStore.back());
    expect(screen.getByTestId('where')).toHaveTextContent('/policies');
  });

  it('keeps the menu on top-level pages and shows no back button without history', () => {
    renderHeader({}, { shellTrail: [{ label: 'Policies' }] });
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
    expect(appBarStore.get().config).toMatchObject({
      variant: 'root',
      showBack: false,
    });
  });

  it('shows a back arrow beside the menu on top-level pages with an earlier page', () => {
    window.history.replaceState({ idx: 1 }, '');
    renderHeader(
      {},
      { entries: ['/home', '/detail'], shellTrail: [{ label: 'Policies' }] },
    );
    expect(appBarStore.get().config).toMatchObject({
      variant: 'root',
      showBack: true,
    });
    act(() => appBarStore.back());
    expect(screen.getByTestId('where')).toHaveTextContent('/home');
  });

  it('hides the back button when asked', () => {
    renderHeader({ back: false }, { entries: ['/a', '/detail'] });
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
  });

  it('runs a custom back action', () => {
    let called = 0;
    renderHeader({ back: () => (called += 1) });
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(called).toBe(1);
    expect(screen.getByTestId('where')).toHaveTextContent('/detail');
  });

  it('shows the title, status, details line and actions', () => {
    renderHeader({
      status: <span>Active</span>,
      meta: 'Jane Doe · Private car',
      action: <button type="button">Renew</button>,
    });
    expect(
      screen.getByRole('heading', { level: 1, name: 'POL-001' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Active')).toBeInTheDocument();
    expect(screen.getByText('Jane Doe · Private car')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Renew' })).toBeInTheDocument();
  });
});
