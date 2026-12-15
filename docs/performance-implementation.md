# Insurance Max performance implementation and verification

Baseline commit c7a20640 · 15 December 2026

## Implemented changes

- Split routed pages and the desktop and mobile overlays at their normal entry points. The build produces gzip and Brotli sidecars for hashed JavaScript and CSS. The static server negotiates those encodings and retains the existing HTML and hashed-asset cache policies. The API compresses eligible JSON reads. The shared HTML no longer makes the unused Google Fonts stylesheet request.
- Shared the in-flight session check and the unread notifications query. The first protected load shows a skeleton before releasing private content. Background checks, retries and authorization enforcement still apply. A company or organization session switch requires a fresh check.
- Deferred the Dashboard Overview request on other tabs, and moved category and product choices behind the access dialog or resolver that uses them. The Users table requests a compact paginated view. Existing list API callers retain their full response shapes. The search input owns its debounced draft so typing leaves sibling toolbar controls alone.
- Batched catalog rule loading by scope, preserving user, department and branch precedence, explicit denials and eligibility checks.

## Before and after

Three cold runs per route and device profile on the seeded local stack. The benchmark used the original desktop and mobile settings, the deployment static server and the real API. The timing cells show browser load, visible heading and completion of route-specific startup requests, in that order. Each number is a median. **JS wire** is the transferred JavaScript response-body size, which includes the effect of compression. **API** counts application requests and OPTIONS separately. **JSON** is decoded response-body size. The JS and API columns show desktop medians. The endpoint CSV includes both device profiles. Refreshed test sessions kept each sweep independent.

| Page | Desktop load / heading / data (s) | Mobile load / heading / data (s) | JS wire (KB) | API + OPTIONS | JSON decoded (KB) |
| --- | --- | --- | ---: | ---: | ---: |
| Dashboard | 1.02 → 0.16 / 4.34 → 0.83 / 6.16 → 2.06 | 4.20 → 1.15 / 6.07 → 2.52 / 8.94 → 3.79 | 3052.2 → 325.2 | 9 + 9 → 7 + 7 | 41.7 → 25.7 |
| Dashboard / Sales | 0.96 → 0.14 / 2.89 → 0.86 / 9.98 → 1.64 | 4.26 → 1.10 / 5.95 → 2.86 / 7.96 → 3.98 | 3052.2 → 325.2 | 10 + 10 → 7 + 7 | 42.8 → 22.8 |
| Users | 0.90 → 0.14 / 3.00 → 0.74 / 7.32 → 1.16 | 4.66 → 0.93 / 5.73 → 2.39 / 8.01 → 3.04 | 3052.2 → 311.3 | 7 + 7 → 5 + 5 | 53.3 → 18.9 |
| Devices | 0.76 → 0.14 / 4.86 → 1.27 / 4.84 → 1.27 | 4.44 → 0.84 / 5.52 → 2.08 / 7.08 → 2.90 | 3052.2 → 310.7 | 7 + 7 → 5 + 5 | 35.2 → 18.8 |
| Sessions | 0.88 → 0.14 / 6.47 → 0.74 / 10.01 → 1.22 | 4.49 → 0.81 / 6.07 → 2.19 / 7.95 → 2.77 | 3052.2 → 309.4 | 7 + 7 → 5 + 5 | 36.1 → 20.8 |
| Category access | 0.84 → 0.16 / 2.45 → 1.06 / 4.26 → 1.23 | 4.68 → 0.80 / 5.77 → 1.94 / 7.57 → 2.64 | 3052.2 → 327.9 | 8 + 8 → 5 + 5 | 38.7 → 19.7 |
| Product access | 0.91 → 0.15 / 1.81 → 0.77 / 4.95 → 1.18 | 4.73 → 0.86 / 5.82 → 2.03 / 8.63 → 2.85 | 3052.2 → 328.2 | 9 + 9 → 5 + 5 | 185.2 → 19.7 |
| Document templates | 1.12 → 0.18 / 3.51 → 0.84 / 5.47 → 1.28 | 4.72 → 1.08 / 5.88 → 2.47 / 7.54 → 3.37 | 3052.2 → 309.4 | 7 + 7 → 5 + 5 | 35.2 → 19.3 |
| Departments | 0.75 → 0.13 / 3.30 → 0.71 / 4.84 → 1.31 | 4.60 → 0.88 / 5.73 → 2.31 / 7.48 → 3.41 | 3052.2 → 327.7 | 8 + 8 → 6 + 6 | 36.0 → 20.1 |
| Audit logs | 0.81 → 0.15 / 3.23 → 0.67 / 5.77 → 1.22 | 4.10 → 1.35 / 5.76 → 3.52 / 7.74 → 4.49 | 3052.2 → 307.6 | 8 + 8 → 6 + 6 | 34.7 → 18.8 |
| TIRAMIS submissions | 0.70 → 0.15 / 3.22 → 0.75 / 4.15 → 1.41 | 4.48 → 1.20 / 5.64 → 2.42 / 7.92 → 3.06 | 3052.2 → 310.1 | 7 + 7 → 5 + 5 | 34.3 → 18.4 |
| Motor quotations | 0.76 → 0.15 / 2.15 → 0.76 / 2.55 → 1.40 | 4.21 → 0.95 / 6.35 → 2.15 / 7.70 → 3.52 | 3054.1 → 328.5 | 7 + 7 → 5 + 5 | 34.4 → 18.5 |
| Motor policies | 0.88 → 0.15 / 3.07 → 0.77 / 3.87 → 1.37 | 4.62 → 1.03 / 5.86 → 2.09 / 7.77 → 3.12 | 3053.8 → 328.3 | 7 + 7 → 5 + 5 | 34.5 → 18.5 |
| Claims | 0.85 → 0.16 / 1.88 → 0.80 / 2.25 → 1.36 | 4.50 → 0.87 / 5.94 → 2.27 / 7.93 → 2.83 | 3060.8 → 311.8 | 7 + 7 → 5 + 5 | 34.3 → 18.4 |
| Finance dashboard | 0.88 → 0.17 / 1.93 → 0.81 / 2.90 → 1.21 | 4.37 → 0.94 / 5.57 → 3.88 / 6.80 → 4.62 | 3052.2 → 322.8 | 7 + 7 → 5 + 5 | 34.2 → 18.3 |
| Finance invoices | 0.76 → 0.16 / 1.70 → 0.80 / 2.32 → 1.23 | 4.63 → 1.10 / 5.76 → 3.45 / 7.76 → 4.26 | 3052.2 → 310.3 | 7 + 7 → 5 + 5 | 34.5 → 18.6 |
| Notifications | 0.83 → 0.16 / 2.23 → 0.78 / 3.57 → 1.33 | 4.93 → 1.12 / 6.07 → 2.50 / 7.91 → 3.27 | 3052.2 → 308.0 | 7 + 7 → 5 + 5 | 34.3 → 18.4 |
| Sign in | 0.94 → 0.16 / 0.93 → 0.51 / — | 4.24 → 1.44 / 4.23 → 2.14 / — | 3052.2 → 300.5 | 0 + 0 → 0 + 0 | 0.0 → 0.0 |
| Root URL → Sign in | 0.81 → 0.16 / 0.94 → 0.31 / — | 4.26 → 1.02 / 4.75 → 1.90 / — | 3052.2 → 300.5 | 0 + 0 → 0 + 0 | 0.0 → 0.0 |

[Per-endpoint measurements after implementation](performance-implementation-requests.csv) report decoded and encoded bytes, response times and request counts. The [baseline audit](performance-audit.md) includes the original endpoint measurements.

Sign in initially loaded 3.05 MB of JavaScript. After route splitting and compression, it loaded 1.12 MB decoded and transferred 301 KB. On the emulated phone, Dashboard data completed in 3.79 s and Users data in 3.04 s.

## Database and interaction checks

- For the same 57 products, the full catalog went from **325 to 20 SQL statements** and the picker ran **19**. The picker returned **10.3 KB** of decoded JSON and matched the full catalog's IDs, names and categories. The category list went from **36 to 14 SQL statements**. The Users first page dropped from **19.4 KB to 0.88 KB**. Its full and compact views returned the same fields shown on screen and matched search results.
- Authorization context went from **17–18 to 9–10 SQL statements**. Devices and Sessions went from **17 to 9** each. The real endpoints continued to reject anonymous requests. The session gate regression test confirms that a changed company or organization session blocks private content until it receives a fresh confirmation.
- Full audit-chain verification on synthetic PostgreSQL data took **18 ms at 1,000 events**, **535 ms at 10,000**, and **2.90 s at 50,000**, using median times over five runs. The sampled keyset plan used the event-number index. A verified-status cache would need a reliable signal for changes to earlier records before it could replace a fresh integrity scan. The app keeps the full verification behavior.
- The sample device/session queries and access-rule lookups already use indexes or inexpensive plans at this volume. The shared tables retain server pagination. Production-sized tenant data and access to the deployment edge remain the inputs for validating production p95, potential indexes and virtualization on long lists.

### Warm navigation and renders

Dashboard startup recorded 12 React commits after the changes, down from 14. Six search keystrokes in Users still sent one GET and reduced the toolbar updates from nine to two. On a warm Users or Overview revisit, the existing page data stayed in the query cache and one background authorization request ran. The Product Access resolver issued the picker request when opened, and reopening the Branches tab reused the cached list. The desktop search keyboard shortcut opened the lazy dialog.

On the emulated phone the median longest main-thread task changed from 1.12 s to 0.58 s on Dashboard, and from 1.70 s to 0.34 s on Users.

## Verification

- Three cold runs for each route and device profile completed with the expected routes and successful startup requests. The browser journey also opened the Product Access resolver and desktop global search.
- The real API returned identical product picker options and matching compact/full Users rows, including a search. Unauthenticated and revoked sessions were rejected by authorization context, Devices and Sessions.
- The generated server negotiated Brotli, gzip and identity responses and retained immutable caching for hashed assets. The shell script passed syntax checking.
- The backend production build, changed-file lint checks and focused catalog and Users tests passed. The frontend production build, type checking and focused regression tests passed.
- The broad frontend run reported one Regulatory and one Payables failure before it was stopped. A single-worker rerun of those two files passed all five tests.
