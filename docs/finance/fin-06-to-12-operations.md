# Operating Finance from cash collection to period close

Open **Finance** in the portal and select the company, legal entity and accounting book. Search the **Finance directory** by task name or submodule code. A user with access to several companies must select the company that owns the transaction. Each workspace shows the actions available under the user's appointment and branch scope.

| Role and task | Where to go | How to finish |
| --- | --- | --- |
| Cashier opens and balances a till | **Cash and bank**, search **FIN-06.17** | Open the assigned till, record receipts and payments with their source references, count cash and submit the closing count. Record any difference and send it for independent review. |
| Treasury reconciles a bank or wallet | **Cash and bank**, **FIN-06.14** and **FIN-06.15** | Select the account and currency, import the statement, agree the opening and closing balances, then match entries. Explain outstanding deposits and payments before signing off. |
| Preparer records a reinsurance payment | **Reinsurance**, **Settlements** | Select the counterparty, branch, direction, currency and method. Obtain approval. For bank or wallet cash, use the reference on an open statement for that account. Where a reference repeats, open the reference in **Statements and reconciliation** and copy the ID from the matching dated line. Multiple settlements sharing a movement can together use its original amount. |
| Budget owner checks a purchase | **Budget workspace**, **Budget commitments** and **Budget versus actual** | Choose the approved version, account, period and dimensions. Review approved budget, posted expenditure and open commitments. Submit an authorized transfer or revision when the remaining amount is insufficient. |
| Reviewer checks a financial control | **Finance assurance workspace** | Open the policy, approval matrix or exception for the selected book. Compare the evidence and amount to the effective mandate, record the decision and follow outstanding corrective actions to closure. |
| External auditor inspects evidence | **My assigned audits** | Open the assigned engagement, select an evidence item and read its approved version. Ask the engagement owner to amend the assignment if the evidence scope needs to change. |
| Insurance accountant recognizes insurance movements | **Insurance accounting workspace**, **FIN-10.17** | Approve the expected groups and components, select the originating memorandum, claim, reinsurance account or other evidence, then submit the signed movement. Match the posted journal to the source and check the period checklist. |
| Tax preparer assesses, files and settles | **Tax and statutory management workspace** | Select the effective rule and the originating transaction. Register input VAT or withholding already posted by Accounts Payable. Obtain independent assessment and return approval, record the filing acknowledgement, and record each payment against its return and code. For an amendment, select the predecessor and review the remaining balance after earlier payments. |
| Controller releases official statements | **Financial reporting workspace** | Select the period, book and currency. Review mappings, subledger differences, notes and comparatives. A reviewer approves the statement version. Open that version to export or distribute it. In the tax report, use the filing reference and linked journals to check payments. |
| Controller closes or reopens a period | **Financial period closing workspace** | Approve the closing calendar. Open the checklist and resolve its exceptions in the originating module. Certify cash, receivables, payables, assets, insurance, tax and GL. Obtain independent close approval and release the period. At year-end, verify the retained-earnings journal and the next period's opening. Record the reason and obtain independent release for a reopening. |

## Resolving a blocked transaction

- If a book is unavailable, the Finance administrator can open **Accounting setup** to check the financial profile, primary-book activation, open period and reviewed release. A role that only reads a book needs a separate appointment to prepare or approve entries.
- In **General ledger**, inspect the original source and the pending approvals. Reviewers compare the accounting date, currency, dimensions and evidence with the document. A retry should return the existing posting. Search by source reference before preparing a correction.
- For a paid reinsurance settlement, reverse the original posted journal through **General ledger** and complete the independent approvals. Resolve any bank match or allocated recovery identified by the application first. Check the statement's remaining amount before submitting a replacement.
- When an official statement or a period is held, use its named subledger and currency to locate the difference. After correcting and posting the source, refresh the reconciliation and submit the statement or certification again.

## Verification before release

The 1 December 2026 verification record links the thirteen audit findings to their local test results and identifies the approvals needed for production. It includes the named Finance scenarios, browser actions and restore control totals. [FIN-01 through FIN-12 verification record](../../audit-output/outputs/finance-remediation-2026-12-01/Verification.json)

On the 1 January 2027 test date, two signed-journal cases used a test approval window that had expired. The other 424 cases passed. The correction changed only the signed-journal test file. The verification record identifies both cases, their successful retest and the results of each completed calendar run. It also records the two interrupted attempts.

Run the finance PostgreSQL suite with `node apps/insurance-portal-service/test/finance/run-isolated-postgres.cjs`. Add `--insurance-journeys` to exercise underwriting, claims, portal payment proof and scheduled jobs against a disposable database. Use `--evidence-dir` to preserve Jest results and the database lifecycle record.

To rehearse recovery locally, add `--restore-rehearsal --test-file finance-first-company.finance-integration.ts --test-name "statutory book period freeze" --evidence-dir ./recovery-evidence` to the finance runner. It writes dump and restore timings, the before and after ledger totals and table digests to `rehearsal.json`. The rehearsal uses two disposable databases and the installed PostgreSQL utilities. On the restored copy, the bank evidence migration can be rolled back and reapplied before the first allocation. Once a settlement links to a statement line, the migration protects that evidence. Use the retained backup and reconcile subsequent activity when recovery is required.

For an approved deployment snapshot, run `node scripts/finance-gl-inventory.cjs` with the read-only connection supplied through `FINANCE_INVENTORY_URL`. Review each company, book, approved closing calendar, ledger overlap and reinsurance bank exception before applying the migration. Keep the inventory and restore control totals with the release evidence. Register provider acknowledgements, operational mail delivery and Finance approval against the environment where they were actually observed.

With Playwright and Chromium available to Node, run the same isolated finance runner with `--browser-journeys --test-file finance-first-company.finance-integration.ts --test-name "FIN-06 operates|FIN-08/09 budgets" --evidence-dir ./ui-evidence`. Set `FINANCE_TEST_BROWSER_BINARY` when using an existing Chromium binary. The browser opens the Finance directory and uses disposable sessions checked by the local API. Keep `browser-cash.json` and `browser-audit.json` with the test results. For staging sign-off, repeat those tasks using the company's actual sign-in, cashier appointment, independent reviewer and assigned auditor.

For a calendar regression, start the test process and its private database under the same test clock. Pass `--expect-business-date YYYY-MM-DD` to the isolated runner. It checks both clocks in the Dar es Salaam time zone before running Jest and records the observed dates in `cluster-lifecycle.json`. Exercise the day before and the first day of the new month and year. Use a separate evidence directory for each run.

On Linux with GNU date and libfaketime, set `FINANCE_TEST_PG_BIN` to the PostgreSQL binary directory and `FINANCE_TEST_CLOCK_LIBRARY` to the absolute path of `libfaketime.so.1`. Run the following from the repository root. The offset applies to Node and the temporary database it starts.

```bash
for business_day in 2026-11-30 2026-12-01 2026-12-31 2027-01-01
do
  target_seconds=$(date -u -d "$business_day 09:00:00" +%s)
  offset_seconds=$((target_seconds - $(date -u +%s)))
  FAKETIME="$(printf '%+d' "$offset_seconds")" \
    FAKETIME_DONT_FAKE_MONOTONIC=1 NO_FAKE_STAT=1 \
    LD_PRELOAD="${FINANCE_TEST_CLOCK_LIBRARY:?Set the libfaketime library path}" \
    node apps/insurance-portal-service/test/finance/run-isolated-postgres.cjs \
      --expect-business-date "$business_day" \
      --evidence-dir "./finance-evidence/$business_day" || exit 1
done
```
