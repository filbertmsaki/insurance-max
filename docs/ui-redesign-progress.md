# UI redesign: progress and next steps

Status as of 2026-12-14. Nothing is committed yet; all changes are in the working tree on branch `tiramis/cover-note-receipt-time`.

The goal is a consistent, minimal and responsive interface across every page of `apps/insurance-portal-web`, with no change to business logic, API contracts, permissions or workflows. The rules every page must follow are in [ui-standards.md](ui-standards.md).

## 1. Current state

| Area | State |
| --- | --- |
| Shared design system (`src/tokens.css`, `src/index.css`, `src/components/**`) | Done. The 72 shared-component tests pass. |
| Module pages (`src/modules/**`) | Partly done: 141 files changed, not yet reviewed. |
| Build | **Broken.** 18 type errors in 2 files (see step 1). |
| Full test suite, lint, production build | Not yet run since the changes. |
| Visual check in a browser | Not done. A harness exists (see step 6). |

### Baseline before the redesign

- `tsc`: 0 errors
- Tests: 130 files, 845 tests, all passing
- Lint: 7 existing errors in `layout/CommandPalette.tsx`, `finance/cash-bank/cash-form.tsx`, `finance/cycles/CyclePage.tsx`, `finance/overview/FinancePortalBook.tsx` and `finance/setup/GuidedLedgerDraft.tsx`. Do not count these as regressions.

## 2. What is done

### Design tokens and theme

- `src/tokens.css` is the single source for colours, radii, shadows and control sizes. Its colours are in `@theme static`, so utilities such as `bg-success-bg`, `text-danger` and `bg-canvas` exist.
- `src/index.css` maps the Tailwind palettes onto the tokens. Blue and indigo are the primary colour, green and emerald success, amber, orange and yellow warning, red and rose danger, sky and cyan info, and slate, gray and zinc neutral. This merged three competing primary colours (#1F4E8C, #405189 and #3B4A8C) into one. Neutral text from `slate-500` up meets WCAG AA contrast.
- `rounded-lg`, `rounded-xl` and `rounded-2xl` all resolve to the 8px card radius; `rounded-md` is the 6px control radius.
- The sidebar and login screen use the primary navy. The unused `src/App.css` was deleted.

### Layout and navigation

- `AppShell` and `PortalShell` no longer render the uppercase title strip or the footer. `PageTitleBar.tsx` was deleted.
- Both shells pass the current route's breadcrumb trail to pages through `BreadcrumbContext` (`components/layout/breadcrumbs.ts`, `useBreadcrumbTrail`).
- Content area: one padding (`px-4 py-5 lg:px-6`) and a 1680px maximum width.
- Header: 60px tall with a bottom border. The fullscreen button is removed. The notification panel is restyled.
- Sidebar: the active item is highlighted with a background, and section titles are no longer uppercase.
- The "Security" menu group is split into **Security** (Devices, Sessions, Security Policy, Audit Log) and **Platform** (API Clients, Reference Data, SaaS Billing, TIRAMIS Integration). Routes and permissions are unchanged.

### Shared components

| Component | Change |
| --- | --- |
| `shared/PageHeader` | The one page header: automatic clickable breadcrumbs, title, `status`, `meta` and `action`. `description` now shows as a help-icon tooltip. `eyebrow` was removed, and the prop was stripped from 54 call sites. On phones the title moves to the app bar. |
| `list-page/ListHeader` | Now built on `PageHeader`. |
| `data-table/DataTable` | Toolbar, selection bar, table and pagination sit in one card. Loading shows inside the card. |
| `ui/card` | 8px radius, solid border, `p-5` header. |
| `ui/badge` | Pill shape, soft tone variants based on the tokens. |
| `shared/StatusBadge` | About 80 status values mapped to five tones. Labels are made readable (`PENDING_APPROVAL` becomes "Pending approval"). Adds `label` and `tone` overrides plus `statusTone()` and `humanizeStatus()`. |
| `ui/dialog` | `size="sm|md|lg|xl|full"` and `side="right"` (full-height drawer). Standard header, footer and close button. |
| `ui/alert-dialog`, `shared/ConfirmDialog` | Aligned with the dialog style; the destructive button uses the danger variant. |
| `shared/ContentStates` | One style for the empty, error and loading states. `TableSkeleton` gained a `bare` prop. |
| `shared/DashboardCard` | Compact KPI tile with a round icon and no hover animation. |
| `shared/DetailSections` | `SectionCard` has a bordered title row and supports `flush`, `className` and `contentClassName`. `KeyValueGrid` is a label-above-value `<dl>`. |
| `shared/DetailPageHeader` | Aligned with `PageHeader`. |
| `ui/table`, `ui/tabs`, `ui/alert`, `ui/tooltip`, `ui/dropdown-menu`, `ui/switch` | Restyled to the standard. Tabs scroll horizontally on small screens. |
| list-page, record-summary, app-bar | About 240 hardcoded hex colours replaced with tokens. Inline font overrides, uppercase labels and text under 12px removed. |

### Documentation

- `docs/ui-standards.md` holds the rules for tokens, typography, layout, headers, cards, tables, forms, dialogs, statuses, icons, content, responsiveness and accessibility.

## 3. Module pass status

Counts are files changed so far. Every changed file still needs review (step 3).

| Module (`src/modules/…`) | Files changed | State | What remains |
| --- | --- | --- | --- |
| portal | 20 | Mostly done | Review. |
| tenant/engagement | 13 | Mostly done | Fix `DocumentDetailPage.tsx`, then review. |
| tenant/product-engine | 13 | Mostly done | Fix `rating-rules/RatingRulesPage.tsx`, then review. |
| tenant/underwrite | 12 | Mostly done | Review. Keep the `ListPage` registers as they are. |
| tenant/customers | 7 | Mostly done | Review. |
| tenant/departments, complaints, branches, sale-points, taxes, security-policy, company-features, analytics, regulatory, reporting, reinsurance | 1–3 each | Mostly done | Review. |
| tenant/finance | 30 of about 80 | Partial | `setup/` (largest), `journals/`, `foundation/`, `planning/`, `cash-bank/` and the remaining registers and detail views. Check the new file `finance/pages/workspace-ui.tsx`. |
| tenant/motor-insurance | 8 of 26 | Partial | Remaining pages. Keep the wizard's structure. |
| tenant/claims | 6 of 42 | Partial | Claim detail page, wizard steps, components. |
| tenant/quotations | 4 of 45 | Partial | Remaining components and dialogs. Keep the wizard and the record header. |
| tenant/policies | 4 of 15 | Partial | Remaining pages and components. |
| platform | 3 of 15 | Partial | Companies, roles, permissions, reference data, API clients. |
| public | 2 | Partial | Finish aligning with the public layout. |
| shared (dashboard, auth, profile, devices, sessions, audit, partners, documents) | 2 | Partial | Dashboard (remove its negative margins and hex background), auth pages, profile, devices, sessions. |
| tenant/motor | 1 of 6 | Partial | Remaining pages. |
| tenant/users | 0 | Not started | List, detail, form and new-user wizard (keep the wizard's steps). |
| pricing | 0 | Not started | All. |
| tenant/non-motor | 0 | Not started | All. |
| tenant/cover-notes | 0 | Not started | All. |
| tenant/tiramis | 0 | Not started | All, plus the navigation merge in step 4. |
| tenant/verifications | 0 | Not started | All. |

Pages that relied on the removed shell title strip and have no `PageHeader` now show no title. Finding and fixing these is part of each module's pass.

## 4. How to proceed

Work in this order. Finish each step before starting the next.

### Step 1: Restore a building app

1. Fix the type errors in `src/modules/tenant/engagement/pages/DocumentDetailPage.tsx` and `src/modules/tenant/product-engine/pages/rating-rules/RatingRulesPage.tsx`. Both were left mid-edit. If a fix is unclear, restore the file with `git checkout -- <file>` and redo it later.
2. Run the type-check (see Commands). It must report 0 errors.
3. Optionally commit the foundation and the reviewed work on a dedicated branch (for example `ui/redesign`) so later steps can be reverted separately.

### Step 2: Finish the module pass

Do one module at a time, in this order: users, tiramis, verifications, cover-notes, pricing, non-motor, motor, then the partial modules (shared, platform, policies, quotations, claims, motor-insurance, finance).

For every routed page and page-level component, apply the checklist in [ui-standards.md](ui-standards.md):

1. Exactly one `PageHeader` at the top, or the existing record header for quotation and policy details. Remove duplicate titles, subtitles, intro paragraphs and hand-built headers (icon tile, h1 and back button).
2. Remove explanatory text, banners that only explain the page, decorative icons, redundant KPIs and cards nested inside cards. Keep warnings, compliance and legal notices, validation messages and essential instructions.
3. No outer padding, background or negative margins. Use `space-y-5` between sections and `gap-4` in grids. Use `max-w-*` only on single-column forms.
4. Use `SectionCard` for titled sections and `KeyValueGrid` for record details.
5. Use `DataTable` with no wrapping card. Small static tables use `ui/table` inside `SectionCard flush`.
6. Use `StatusBadge` or `Badge` variants instead of custom-coloured badges.
7. Create and edit forms with more than about three fields use `<DialogContent side="right">`. Destructive actions use `ConfirmDialog`.
8. No uppercase labels, no text under 12px, no hex colours, no off-palette colours (purple, violet, pink, teal, lime).
9. Use `Skeleton`, `TableSkeleton`, `EmptyState` and `ErrorState` for loading, empty and error states.
10. Icon-only buttons need an `aria-label`; decorative icons need `aria-hidden`.

Rules for this step:

- Do not change API calls, query keys, payloads, schemas, permission checks, route paths or workflow steps. Every field, action and permission gate must stay reachable.
- If an improvement would change behaviour, do not build it; add it to the proposals list in section 6.
- Run that module's tests after each module and keep them green. Update a test assertion only when it checks presentational text that was deliberately removed.
- Follow `AGENTS.md`: no internal codes such as FIN-01 or G04 in user-facing text.

### Step 3: Review the unreviewed changes

The 141 files changed by the interrupted agents have not been checked. For each module, read the diff (`git diff -- src/modules/<module>`) and confirm:

- No handler, mutation, query, permission check or route changed.
- No field, button, link or tab disappeared without an identical one remaining on the page.
- Warnings, regulatory statuses (TIRAMIS) and finance compliance messages are still present.

### Step 4: Merge the TIRAMIS monitoring navigation

- Add a shared tab bar (links) across `TiramisDashboardPage`, `TiramisFailedSubmissionsPage`, `TiramisRetryablePage` and `TiramisHealthPage`.
- In `components/layout/nav-config.ts`, set `directoryOnly: true` on the Failed, Retryable and Health links. They stay reachable from search and breadcrumbs, and the sidebar group drops from 7 items to 4.
- Keep the route paths unchanged.
- Leave the flat Claims menu and the Finance menu as they are; their structure is a deliberate earlier decision (see `claims/__tests__/claims.test.ts` and the finance navigation commits).

### Step 5: Run the full verification

All four checks in the Commands section must pass. The lint errors must not exceed the 7 in the baseline.

### Step 6: Check pages in a browser

- Harness: `ui-harness.html` and `test/ui-harness.tsx` render the real app with a mocked signed-in session and a stubbed API that returns empty lists. They need no backend or database.
- Start it with `VITE_APP_PORT=9192 npx vite --port 9192 --strictPort` from `apps/insurance-portal-web`.
- Open `http://localhost:9192/ui-harness.html?path=/apps/users`, replacing the path with any route. Add `&scope=platform` for platform admin pages.
- Check at 360, 768, 1280 and 1920px wide:
  - Exactly one title per page.
  - No page-level horizontal scroll; wide tables scroll inside their container.
  - No overlapping content.
  - Visible focus states.
  - Phone header actions wrap and stay visible.
- After the empty-state check, test real data against a running backend with a test account, covering each role.
- Delete the two harness files when finished. They are not part of the app.

### Step 7: Final consistency audit and report

- Search for leftovers: `rounded-xl|rounded-2xl`, `uppercase tracking`, `text-\[1[01]px\]`, `-\[#`, `purple|violet|pink|teal`, `eyebrow`, and `<Card` wrapping `<DataTable`.
- Write the final report: pages reviewed, issues fixed, components standardized, content removed, navigation changes, responsive and accessibility changes, test results, and open issues.

## 5. Commands

Run these from `D:\Projects\Personal\insurance-max\apps\insurance-portal-web`. Use PowerShell with an uppercase `D:` path: Vitest fails with "failed to find the current suite" when the working directory is a lowercase `d:` path.

```powershell
Set-Location D:\Projects\Personal\insurance-max\apps\insurance-portal-web

npx tsc -p tsconfig.app.json --noEmit         # types (about 2 minutes)
npx vitest run                                # all tests (about 2 minutes)
npx vitest run src/modules/tenant/users       # one module
npm run lint                                  # ESLint
npm run build                                 # production build
npx prettier --write <changed files>          # format only the files you changed
```

## 6. Proposals (not built; need approval because they change behaviour)

- Turning the Claims sidebar's six queue links into one collapsible group. A test currently requires flat links.
- Removing "New Claim" from the sidebar, since the claims list already has the button.
- Any proposals recorded while finishing step 2.

## 7. Risks and notes

- **Global visual change:** the palette remap affects every page at once, including pages not yet reviewed. Expect colour differences on unreviewed pages until they are checked.
- **Status labels:** `StatusBadge` now makes labels readable, so unmapped statuses read "Pending approval" instead of `PENDING_APPROVAL`. Tests that assert raw status text may need updating.
- **Pages without a header:** routed pages without a `PageHeader` show no title until fixed in step 2.
- **Fullscreen button:** removed from the header; the browser's own fullscreen (F11) remains.
- **Line endings:** Git warns about CRLF/LF in many touched files. Set or confirm `.gitattributes` before committing to avoid noisy diffs.
