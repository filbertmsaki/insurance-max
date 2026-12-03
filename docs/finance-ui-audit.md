# Finance form UI audit

The Quotation Wizard uses 44 px controls, compact labels, shared focus and disabled states, and a responsive form grid. Its main form groups use subtle dividers, while repeated items have individual borders. Primary and secondary actions use the shared Button variants. Its setup and navigation patterns informed the Finance stage and task styling.

Finance uses the application’s Input, Textarea, NativeSelect, Button, Label, Card, Alert and Tabs. The shared control tokens provide sizing, color, focus, disabled and read-only states. Existing searchable controls and lookup flows keep their interaction. Native selections, checkbox groups, dates and file uploads retain their browser behavior and existing handlers.

| Finance area | Forms and components reviewed | UI changes |
| --- | --- | --- |
| Setup and configuration | First and additional book setup, book management, company legal records, setup stages and tasks, static and repeated setup fields, product scope, chart editor and CSV import, evidence, allocation review, ledger setup documents, operating book and postings | Shared controls and labels, responsive setup grids, consistent repeated items, review feedback, and current-step and keyboard focus styles |
| Foundation and general ledger | Book and configuration selectors, journal search, trial balance filters, journal lines, program forms, supporting documents, premium measurements and bank settlement evidence | Shared controls, date alignment, responsive journal rows, and consistent error and success feedback |
| Accounts payable | Supplier and employee document forms, supplier invoice lines and allocations, evidence, opening import, payment schedule, and register actions | Aligned fields, responsive repeated rows, and consistent file inputs, checkboxes and feedback |
| Accounts receivable | Customer and document forms, cash and statement adjustments, evidence, opening import and account actions | Shared fields, responsive statement rows, and consistent upload controls and feedback |
| Cash and bank | Document entry, transaction and split matching, statement import and mapping, evidence and reconciliation controls | Shared labels, file fields and checkboxes, clear grouping, and consistent feedback |
| Fixed assets and leases | Asset and lease transactions, source selection, posting accounts, register controls and revaluation | Responsive transaction and posting account groups, shared fields and consistent choice styles |
| Financial reporting, planning and assurance | Report filters, mapping, disclosures and statements, consolidated and advanced reports, budgets and approvals, assurance register and assigned audit inputs | Shared fields and panels, aligned checklists and report rows, responsive monthly allocation, and consistent feedback |
| Finance workflows and monitoring | Transaction cycles, source and integration setup, integration imports and filters, and event replay | Shared field and file styles, field grouping, and existing status and validation messages presented consistently |
| Billing, reconciliation and overview | Manual invoice, invoice billing and operator actions, invoice and payment dimensions, reconciliation creation and import, overview filters and Finance task search | Aligned labels and selectors, responsive line items, clearer action rows and consistent feedback. The task search already uses a shared input |

The dashboard, navigation, and read-only invoice, receipt, payment, refund, reconciliation, commission and journal views were checked for form entry points. The form scope includes editable areas, filters and setup steps. A separate redesign of read-only registers and detail views is outside this form pass.

- [x] Inventory the forms and match their control, section, button and feedback styles to the Quotation Wizard.
- [x] Apply the styling across Finance while preserving the existing fields, native behaviors and workflows.
- [x] Verify production build and TypeScript checking. All 176 Finance regression tests passed across 31 files.
- [x] Check changed files with ESLint. All reported issues also exist in the baseline, with two Fast Refresh findings in the cash form and one explicit type finding in the cycles page.
- [x] Exercise 12 representative form surfaces in Chromium with fixture data at 320, 768 and 1280 px. Checks covered horizontal overflow, control heights, keyboard selection, checkbox interaction, setup navigation, journal line creation and the onboarding submission payload.
- [x] Compare existing form and action props, callbacks and constraints against the baseline across the 49 changed Finance TSX files.
- [ ] Live backend acceptance and exhaustive visual testing across all roles and workflow states remain unverified.

Implementation changes are confined to the Finance frontend and its stylesheet import. The Quotation Wizard, service APIs, database, financial logic, validation rules, request payloads and access controls are unchanged.
