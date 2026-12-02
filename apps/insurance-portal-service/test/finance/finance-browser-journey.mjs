import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';

const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);
const {
  origin: api,
  journey,
  actors,
  data,
} = JSON.parse(Buffer.concat(chunks).toString());
assert.equal(new URL(api).hostname, '127.0.0.1');
assert.equal(process.env.FINANCE_TEST_PG_ENABLED, '1');
const web = fileURLToPath(
  new URL('../../../insurance-portal-web/', import.meta.url),
);
const webRequire = createRequire(join(web, 'package.json'));
const { createServer } = await import(
  pathToFileURL(webRequire.resolve('vite')).href
);
const { chromium } = createRequire(import.meta.url)('playwright');
const vite = await createServer({
  root: web,
  configFile: join(web, 'vite.config.ts'),
  cacheDir: join(tmpdir(), 'finance-browser-vite'),
  logLevel: 'error',
  server: {
    host: '127.0.0.1',
    strictPort: false,
    port: 5173,
    hmr: false,
    open: false,
    proxy: {
      '/backend': {
        target: api,
        rewrite: (path) => path.slice('/backend'.length),
      },
    },
  },
  plugins: [
    {
      name: 'finance-browser-acceptance',
      enforce: 'pre',
      configureServer(server) {
        server.middlewares.use(async (req, res, next) => {
          if (!(req.url ?? '').startsWith('/apps/finance')) return next();
          try {
            const page = await server.transformIndexHtml(
              '/finance-acceptance.html',
              '<html><body><div id="root"></div><script type="module" src="/test/finance-browser.tsx"></script></body></html>',
            );
            res.setHeader('Content-Type', 'text/html');
            res.end(page);
          } catch (error) {
            next(error);
          }
        });
      },
    },
  ],
});
let browser;
const steps = [];
try {
  await vite.listen();
  const origin = 'http://127.0.0.1:' + vite.httpServer.address().port;
  browser = await chromium.launch({
    headless: true,
    ...(process.env.FINANCE_TEST_BROWSER_BINARY
      ? { executablePath: process.env.FINANCE_TEST_BROWSER_BINARY }
      : {}),
  });
  async function open(actor) {
    const context = await browser.newContext();
    await context.route('**/*', (route) =>
      new URL(route.request().url()).origin === origin
        ? route.continue()
        : route.abort(),
    );
    await context.addInitScript((state) => {
      window.financeAcceptanceSession = state;
    }, actor);
    const page = await context.newPage();
    page.setDefaultTimeout(60000);
    page.on('pageerror', (error) => process.stderr.write(error.message + '\n'));
    return page;
  }
  async function task(page, term, href) {
    await page.goto(origin + '/apps/finance');
    await page
      .getByRole('searchbox', { name: 'Find a finance task' })
      .fill(term);
    await page
      .locator('a[href*="' + href + '"]')
      .first()
      .click();
  }
  async function posted(page, path, click) {
    const response = page.waitForResponse(
      (r) =>
        r.request().method() === 'POST' && new URL(r.url()).pathname === path,
    );
    await click();
    const result = await response;
    const body = await result.json();
    assert.ok(
      result.ok(),
      'HTTP ' + result.status() + ' ' + (body.error?.message ?? path),
    );
    return body.data ?? body;
  }
  if (journey === 'cash') {
    const preparer = await open(actors[0]),
      reviewer = await open(actors[1]);
    for (const kind of ['BANK', 'OPEN']) {
      await task(
        preparer,
        kind === 'BANK' ? 'FIN-06.01' : 'FIN-06.17',
        '/cash-bank',
      );
      await preparer
        .getByLabel('Accounting book', { exact: true })
        .selectOption(data.bookId);
      await preparer
        .getByLabel('Operation', { exact: true })
        .selectOption(kind);
      const form = preparer.locator('form').filter({
        has: preparer.getByRole('button', { name: 'Submit for review' }),
      });
      const reference = 'BROWSER-' + kind;
      await form
        .getByLabel(kind === 'BANK' ? 'Code' : 'Document reference', {
          exact: true,
        })
        .fill(reference);
      if (kind === 'BANK') {
        await form.getByLabel('Name', { exact: true }).fill('Acceptance bank');
        await form.getByLabel('Bank branch or operator').fill('Head Office');
      } else {
        await form.getByLabel('Account or till').selectOption(data.till);
        await form.getByLabel('Amount', { exact: true }).fill(data.float);
      }
      await form
        .getByLabel('Supporting document version')
        .selectOption(data.evidence);
      const doc = await posted(
        preparer,
        '/backend/tenant/finance/cash-bank',
        () => form.getByRole('button', { name: 'Submit for review' }).click(),
      );
      assert.equal(doc.state, 'PENDING');
      steps.push({
        role: kind === 'BANK' ? 'preparer' : 'cashier',
        action: kind,
        reference,
        state: doc.state,
      });
      await task(reviewer, 'Cash and bank document review', '/cash-bank');
      await reviewer
        .getByLabel('Accounting book', { exact: true })
        .selectOption(data.bookId);
      await reviewer
        .getByRole('button', { name: 'Review and history', exact: true })
        .click();
      await reviewer.getByLabel('Find document').fill(reference);
      await reviewer
        .getByLabel('Decision reason')
        .fill('Independently checked the supporting document and amount.');
      const checked = await posted(
        reviewer,
        '/backend/tenant/finance/cash-bank/' + doc.id + '/review',
        () =>
          reviewer
            .getByRole('row')
            .filter({ hasText: reference })
            .getByRole('button', { name: 'Approve', exact: true })
            .click(),
      );
      assert.ok(
        ['APPROVED', 'POSTED', 'ACTIVE', 'COMPLETED'].includes(checked.state),
        'Review state ' + checked.state,
      );
      steps.push({
        role: 'reviewer',
        action: 'approve ' + kind,
        reference,
        state: checked.state,
      });
    }
  } else if (journey === 'finance-overview') {
    const maker = await open(actors[0]),
      reviewer = await open(actors[1]);
    await task(maker, 'Receivables dashboard', '/dashboard?view=receivables');
    await maker
      .getByLabel('Accounting book', { exact: true })
      .selectOption(data.bookId);
    await maker.getByLabel('From', { exact: true }).fill(data.from);
    await maker.getByLabel('Through', { exact: true }).fill(data.to);
    await maker.getByText(data.reference, { exact: true }).waitFor();
    await maker.getByLabel('Through', { exact: true }).fill(data.after);
    await maker
      .getByText(data.reference, { exact: true })
      .waitFor({ state: 'detached' });
    steps.push({
      role: 'preparer',
      action: 'compare month-end receivables',
      reference: data.reference,
    });
    await maker.getByLabel('Through', { exact: true }).fill(data.to);
    await maker.getByLabel('Branch', { exact: true }).selectOption(data.branch);
    await maker
      .getByLabel('Transaction currency', { exact: true })
      .selectOption('TZS');
    await maker
      .getByLabel('Dashboard', { exact: true })
      .selectOption('manager');
    for (const [link, endpoint, dateParam, dateLabel] of [
      ['Open customer aging', 'customer-accounts/reports', 'to', 'As of'],
      [
        'Open supplier payment schedule',
        'payables/schedule',
        'payOn',
        'Due on or before',
      ],
      ['Open asset register', 'fixed-assets', 'asOf', 'Register as of'],
      ['Cash flow forecasts', 'cash-bank/forecast', 'to', 'Forecast through'],
      ['Budget versus actual', 'planning', 'asOf', 'Month to date through'],
    ]) {
      const loaded = maker.waitForResponse((r) => {
        const url = new URL(r.url());
        return (
          url.pathname === '/backend/tenant/finance/' + endpoint &&
          url.searchParams.get('bookId') === data.bookId &&
          url.searchParams.get('branch') === data.branch &&
          url.searchParams.get('currency') === 'TZS' &&
          url.searchParams.get(dateParam) === data.to
        );
      });
      await maker.getByRole('link', { name: link, exact: true }).click();
      if (
        !(await loaded).ok() ||
        (await maker.getByLabel(dateLabel, { exact: true }).inputValue()) !==
          data.to
      )
        throw new Error(
          'The dashboard reporting selection was lost at ' + link,
        );
      steps.push({ role: 'preparer', action: link, through: data.to });
      await maker.goBack();
    }
    await task(maker, 'Source systems', '/integrations?view=sources');
    await maker
      .getByLabel('Accounting book', { exact: true })
      .selectOption(data.bookId);
    await maker
      .getByLabel('Source code', { exact: true })
      .fill('BROWSER_SOURCE');
    await maker
      .getByLabel('Source name', { exact: true })
      .fill('Browser acceptance source');
    const source = await posted(
      maker,
      '/backend/tenant/finance/integrations/sources',
      () =>
        maker
          .getByRole('button', { name: 'Submit source', exact: true })
          .click(),
    );
    assert.equal(source.state, 'PENDING');
    await task(reviewer, 'Source systems', '/integrations?view=sources');
    await reviewer
      .getByLabel('Accounting book', { exact: true })
      .selectOption(data.bookId);
    await reviewer
      .getByLabel('Decision or replay reason')
      .fill('Verified source registration in the portal');
    const row = reviewer.getByRole('row').filter({ hasText: 'BROWSER_SOURCE' });
    const result = await posted(
      reviewer,
      '/backend/tenant/finance/integrations/sources/' + source.id + '/decision',
      () => row.getByRole('button', { name: 'approve', exact: true }).click(),
    );
    assert.equal(result.state, 'ACTIVE');
    await reviewer.getByLabel('Integration workspace').selectOption('monitor');
    await reviewer
      .getByRole('heading', { name: 'Signed payment collections' })
      .waitFor();
    await reviewer
      .getByLabel('Search integration history')
      .fill(data.failedBatch);
    await reviewer.getByRole('button', { name: 'Search', exact: true }).click();
    await reviewer.waitForURL(
      (url) => url.searchParams.get('search') === data.failedBatch,
    );
    const oldBatch = reviewer
      .getByRole('row')
      .filter({ hasText: data.failedBatch });
    await oldBatch.waitFor();
    await reviewer.getByLabel('Unresolved items only').check();
    await reviewer.waitForURL(
      (url) => url.searchParams.get('unresolved') === 'true',
    );
    await reviewer
      .getByLabel('Decision or replay reason')
      .fill('Recheck the historical exception');
    const replay = await posted(
      reviewer,
      '/backend/tenant/finance/integrations/batches/' +
        data.failedBatch +
        '/replay',
      () =>
        oldBatch.getByRole('button', { name: 'Replay', exact: true }).click(),
    );
    assert.equal(replay.id, data.failedBatch);
    assert.ok(replay.attempts > 1);
    await task(reviewer, 'Compliance dashboard', '/dashboard?view=compliance');
    await reviewer
      .getByLabel('Accounting book', { exact: true })
      .selectOption(data.bookId);
    await reviewer
      .getByLabel('Branch', { exact: true })
      .selectOption(data.caseBranch);
    await reviewer
      .getByRole('link', { name: 'Coast control exception' })
      .click();
    await reviewer
      .getByRole('heading', { name: 'Coast control exception' })
      .waitFor();
    assert.equal(new URL(reviewer.url()).searchParams.get('case'), data.caseId);
    steps.push({
      role: 'reviewer',
      action:
        'approve source, replay an older failed import and open a branch compliance case',
      reference: 'BROWSER_SOURCE',
    });
  } else {
    assert.equal(journey, 'audit');
    const reader = await open(actors[0]);
    await task(reader, 'My assigned audits', '/audit-engagements');
    await reader
      .getByRole('heading', { name: 'Assigned audit engagements' })
      .waitFor();
    await reader.getByText(new RegExp(data.reference, 'i')).first().waitFor();
    await reader.getByText(new RegExp(data.finding, 'i')).first().waitFor();
    assert.equal(
      await reader
        .getByRole('button', { name: /approve|verify|post payment/i })
        .count(),
      0,
    );
    steps.push({
      role: 'auditor',
      action: 'read assigned engagement and finding',
      reference: data.reference,
    });
  }
  await writeFile(
    resolve(
      process.env.FINANCE_TEST_BROWSER_DIR,
      'browser-' + journey + '.json',
    ),
    JSON.stringify(
      {
        environment: 'isolated local API, production components and Chromium',
        steps,
      },
      null,
      2,
    ),
  );
} finally {
  await browser?.close();
  await vite.close();
}
