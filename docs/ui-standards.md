# UI standards (insurance portal web)

These rules keep every page in `apps/insurance-portal-web` looking and behaving like one application. Use the shared components; do not restyle them per page.

## Tokens

`src/tokens.css` is the single source for colours, radii and control sizes. `src/index.css` maps the Tailwind palettes onto it, so `blue-*`/`indigo-*` are the primary colour, `green-*`/`emerald-*` success, `amber-*`/`orange-*`/`yellow-*` warning, `red-*`/`rose-*` danger, `sky-*`/`cyan-*` info and `slate-*`/`gray-*`/`zinc-*` neutrals.

- Prefer semantic utilities: `bg-primary-600`, `text-success`, `bg-success-bg`, `border-danger-border`, `bg-canvas`, `text-text-muted`.
- Neutral text: `text-slate-900` (primary), `text-slate-600` (secondary), `text-slate-500` (meta). Do not use `slate-400` or lighter for text people must read.
- No hex colours in class names (`text-[#...]`) and no `purple`, `violet`, `pink`, `teal` or `lime`.
- Radii: `rounded-md` for controls, `rounded-lg` for cards, dialogs and panels, `rounded-full` for badges, avatars and icon circles. `rounded-xl`/`2xl` resolve to the card radius; use `rounded-lg`.
- Shadows: `shadow-sm` on cards only. Menus and popovers use `shadow-md`, dialogs `shadow-xl`. No hover lift or translate effects.

## Typography

| Use | Classes |
| --- | --- |
| Page title (h1) | `PageHeader` only: `text-xl font-semibold` |
| Section title (h2) | `text-[15px] font-semibold text-slate-900` (CardTitle, SectionCard) |
| Body and table text | `text-[13px]` / `text-sm` |
| Labels and meta | `text-xs font-medium text-slate-500` |
| KPI values | `text-[22px] font-semibold tabular-nums` (DashboardCard) |

No uppercase-tracked labels, no eyebrows, no font sizes under 12px except badge counts.

## Page layout

The shell (`AppShell`, `PortalShell`) provides the padding and a 1680px maximum width. Pages do not add outer padding, background or their own maximum width, except single-column forms and settings (`max-w-3xl` or `max-w-4xl`).

Every page starts with exactly one `PageHeader`:

```tsx
<PageHeader
  title="Departments"
  action={<Button onClick={openCreate}><Plus className="h-4 w-4" />New department</Button>}
/>
```

- Breadcrumbs come from the route automatically. Do not repeat the title, a subtitle or the breadcrumb in the page body.
- `description` renders as a help icon beside the title. Use it only when the page is not self-explanatory, in one short sentence. Most pages need none.
- Actions sit at the right of the header; the primary action goes last. Secondary actions use `variant="outline"`; more than three go in an `ActionMenu`.
- Detail pages use `PageHeader` with `status={<StatusBadge status={record.status} />}` and `meta` for the record number, or the existing `RecordSummaryHeader`/`DetailPageHeader` for quotations and policies. Breadcrumbs link back to the list, so a separate back button is unnecessary.
- Vertical rhythm: `space-y-5` between page sections, `gap-4` in grids.

## Sections and cards

- One card level. Use `SectionCard` (title, optional action, body) or `Card` + `CardHeader`/`CardContent`. Do not put cards inside cards; inside a card, group with a heading and `divide-y` or a border-t.
- Record details use `KeyValueGrid` (label above value).
- KPI rows use `DashboardCard` in `grid gap-4 sm:grid-cols-2 xl:grid-cols-4`. Show a KPI only when people act on it; do not repeat numbers shown in the table below.

## Tables

- Server lists use `DataTable` (`@/components/data-table`) with `useServerTable`. It renders the toolbar, table and pagination in one card; do not wrap it in another `Card`.
- Underwriting registers use `ListPage`.
- Small static tables use `Table` from `@/components/ui/table` inside a `SectionCard flush`. No raw `<table>` styling.
- Row actions go in `rowActions` (the trailing menu). Statuses use `StatusBadge`. Empty cells show `—`.
- Wide tables scroll inside the table container, never the page.

## Forms

- Controls come from `@/components/ui` (`Input`, `NativeSelect`, `Select`, `Combobox`, `DatePicker`, `Textarea`, `Checkbox`, `Switch`, `FormField`). They share 44px height, focus ring, invalid and disabled styles.
- Layout: `grid gap-4 sm:grid-cols-2` (or `lg:grid-cols-3` for dense forms); full-width fields use `sm:col-span-2`.
- Form actions are right-aligned at the end: Cancel (`outline`) then the primary action.
- Validation messages appear under the field. Required fields are marked by the field component.

## Dialogs and drawers

- Create and edit forms: `<DialogContent side="right" size="md|lg">` (full-height drawer, full screen on phones).
- Short tasks and previews: centred `DialogContent` with `size="sm|md|lg|xl"`.
- Destructive or irreversible actions: `ConfirmDialog` with a specific title ("Delete department?") and consequence.
- Use `DialogHeader`/`DialogTitle`/`DialogFooter`; do not hand-build headers or close buttons.

## Status, feedback and states

- `StatusBadge status={value}` maps any status to one of five tones (success, warning, danger, info, muted) and a readable label. Pass `tone` or `label` only to override. Do not colour `Badge` with custom classes.
- Use `Alert` only for information that changes what someone does (warnings, blocked actions, errors). Do not use banners to explain a page.
- Loading: `Skeleton`/`TableSkeleton`. Empty: `EmptyState`. Errors: `ErrorState` with retry. Toasts (`sonner`) confirm completed actions.

## Icons

- `lucide-react`, `h-4 w-4` in buttons and menus, `h-5 w-5` in KPI circles. Icon circles: `h-10 w-10 rounded-full bg-primary-50 text-primary-600` (or the tone pair).
- Decorative icons get `aria-hidden`. Icon-only buttons need `aria-label`.

## Content

- Say what something is in as few words as possible. Remove subtitles, helper paragraphs and banners that restate the title or explain obvious actions.
- Use business language in labels and errors; do not show internal module or phase codes (FIN-01, G04 and similar).
- Keep important warnings, legal notices, and instructions people need to complete a task correctly.

## Responsive and accessibility

- Breakpoints: phone < 768px, tablet 768–1023px, desktop ≥ 1024px. Test at 360, 768, 1280 and 1920px.
- On phones the page title moves to the app bar; header actions wrap and stay visible.
- Touch targets are at least 44px on phones (the Button and control tokens handle this).
- Every input has a label; focus is visible on every interactive element; state is never shown by colour alone.
