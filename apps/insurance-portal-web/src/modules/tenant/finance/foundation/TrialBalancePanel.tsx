import {
  Table,
  TableCaption,
  TableHeader,
  TableRow,
  TableHead,
  TableBody,
  TableCell,
  TableFooter,
} from '@/components/ui/table';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  foundationReadApi,
  type FoundationScope,
  type FoundationDocumentSummary,
} from './api';
import { NativeSelect } from '@/components/ui/native-select';
import { Input } from '@/components/ui/input';

const today = () => new Date().toISOString().slice(0, 10);

export function TrialBalancePanel({
  scope,
  identity,
}: {
  scope: FoundationScope;
  identity: string[];
}) {
  const [openingId, setOpeningId] = useState('');
  const [from, setFrom] = useState(today());
  const [to, setTo] = useState(today());
  const [request, setRequest] = useState<{
    opening: FoundationDocumentSummary;
    from: string;
    to: string;
  } | null>(null);
  const [accountCode, setAccountCode] = useState('');
  const [offset, setOffset] = useState(0);
  const openings = useQuery({
    queryKey: [
      'finance-foundation',
      ...identity,
      scope.bookId,
      'reviewed-openings',
    ],
    queryFn: ({ signal }) =>
      foundationReadApi.documents(scope, 'OPENING', signal),
    retry: false,
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: true,
  });
  const available =
    openings.data?.filter((item) => item.state === 'REVIEWED') ?? [];
  const selected = available.find((item) => item.id === openingId);
  const report = useQuery({
    queryKey: [
      'finance-foundation',
      ...identity,
      scope.bookId,
      'trial-balance',
      request?.opening.id,
      request?.opening.subject_hash,
      request?.from,
      request?.to,
    ],
    queryFn: ({ signal }) =>
      foundationReadApi.trialBalance(scope, request!, signal),
    enabled: Boolean(
      request &&
      available.some(
        (item) =>
          item.id === request.opening.id &&
          item.subject_hash === request.opening.subject_hash,
      ),
    ),
    retry: false,
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: true,
  });
  const current =
    request &&
    selected?.id === request.opening.id &&
    selected.subject_hash === request.opening.subject_hash &&
    from === request.from &&
    to === request.to;
  const visible =
    current && !openings.isError && !report.isError ? report.data : undefined;
  const account = useQuery({
    queryKey: [
      'finance-foundation',
      ...identity,
      scope.bookId,
      'account-ledger',
      request?.opening.id,
      request?.from,
      request?.to,
      accountCode,
      offset,
      visible?.evidenceHash,
    ],
    queryFn: ({ signal }) =>
      foundationReadApi.accountLedger(
        scope,
        {
          ...request!,
          accountCode,
          offset,
          expectedEvidenceHash: visible!.evidenceHash,
        },
        signal,
      ),
    enabled: Boolean(
      visible?.rows.some((row) => row.accountCode === accountCode),
    ),
    retry: false,
    staleTime: 0,
    gcTime: 0,
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle>Trial balance</CardTitle>
        <p className="text-sm text-slate-500">
          Read certified account totals for one book and accounting period. The
          end date is exclusive.
        </p>
      </CardHeader>
      <CardContent className="space-y-4">
        {openings.isError ? (
          <Alert variant="destructive">
            <AlertTitle>Opening certificates unavailable</AlertTitle>
            <AlertDescription>
              Refresh the book to verify access again.
            </AlertDescription>
          </Alert>
        ) : null}
        <div className="grid min-w-0 items-end gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <label className="finance-field">
            Reviewed opening
            <NativeSelect
              containerClassName="finance-select"
              value={openingId}
              onChange={(event) => {
                setOpeningId(event.target.value);
                setRequest(null);
              }}
            >
              <option value="">Select certificate</option>
              {available.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.document_key} · {item.mode} · v{item.version}
                </option>
              ))}
            </NativeSelect>
          </label>
          <label className="finance-field">
            Trial balance from
            <Input
              type="date"
              value={from}
              onChange={(event) => {
                setFrom(event.target.value);
                setRequest(null);
              }}
            />
          </label>
          <label className="finance-field">
            To (exclusive)
            <Input
              type="date"
              value={to}
              onChange={(event) => {
                setTo(event.target.value);
                setRequest(null);
              }}
            />
          </label>
        </div>
        {!openings.isLoading && available.length === 0 ? (
          <p className="text-sm text-slate-500">
            No reviewed opening certificate is available in the latest 50
            records.
          </p>
        ) : null}
        <Button
          disabled={
            !selected || !from || !to || from >= to || report.isFetching
          }
          onClick={() => {
            setAccountCode('');
            setOffset(0);
            if (current) void report.refetch();
            else setRequest({ opening: selected!, from, to });
          }}
        >
          Read trial balance
        </Button>
        {report.isError && current ? (
          <Alert variant="destructive">
            <AlertTitle>Trial balance unavailable</AlertTitle>
            <AlertDescription>
              The selected evidence or period could not be verified. No totals
              are shown.
            </AlertDescription>
          </Alert>
        ) : null}
        {report.isFetching && current ? (
          <p role="status">Verifying ledger totals…</p>
        ) : null}
        {visible ? (
          <>
            <p className="text-sm">
              {visible.mode} · {visible.currency} · {visible.rows.length}{' '}
              accounts · evidence {visible.evidenceHash.slice(0, 16)}…
            </p>
            <div className="overflow-x-auto">
              <Table className="w-full text-left text-sm">
                <TableCaption className="sr-only">
                  Trial balance for {scope.book_code}
                </TableCaption>
                <TableHeader>
                  <TableRow className="border-b">
                    {['Account', 'Opening', 'Debit', 'Credit', 'Closing'].map(
                      (name) => (
                        <TableHead className="p-2" scope="col" key={name}>
                          {name}
                        </TableHead>
                      ),
                    )}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {visible.rows.map((row) => (
                    <TableRow className="border-b" key={row.accountCode}>
                      <TableCell className="p-2">
                        <Button
                          variant="link"
                          onClick={() => {
                            setOffset(0);
                            setAccountCode(row.accountCode);
                          }}
                        >
                          {row.accountCode}
                        </Button>
                      </TableCell>
                      <TableCell className="p-2">{row.opening}</TableCell>
                      <TableCell className="p-2">{row.debit}</TableCell>
                      <TableCell className="p-2">{row.credit}</TableCell>
                      <TableCell className="p-2">{row.closing}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
                <TableFooter>
                  <TableRow className="font-semibold">
                    <TableHead className="p-2" scope="row">
                      Period totals
                    </TableHead>
                    <TableCell />
                    <TableCell className="p-2">{visible.totalDebit}</TableCell>
                    <TableCell className="p-2">{visible.totalCredit}</TableCell>
                    <TableCell />
                  </TableRow>
                </TableFooter>
              </Table>
            </div>
            {accountCode && account.isError ? (
              <Alert variant="destructive">
                <AlertTitle>Account activity unavailable</AlertTitle>
                <AlertDescription>
                  Read the trial balance again to refresh the account evidence.
                </AlertDescription>
              </Alert>
            ) : null}
            {accountCode && account.isFetching ? (
              <p role="status">Verifying account activity…</p>
            ) : null}
            {accountCode &&
            account.data &&
            !account.isError &&
            account.data.evidenceHash === visible.evidenceHash ? (
              <div className="rounded-md border p-4">
                <h3 className="font-semibold">Account {accountCode}</h3>
                <p className="text-sm">
                  {account.data.lineCount} transaction lines · closing{' '}
                  {account.data.closing} {account.data.currency}
                </p>
                <div className="overflow-x-auto">
                  <Table className="w-full text-left text-sm">
                    <TableCaption className="sr-only">
                      Account transaction lines
                    </TableCaption>
                    <TableHeader>
                      <TableRow>
                        {[
                          'Date',
                          'Journal',
                          'Source reference',
                          'Branch',
                          'Debit',
                          'Credit',
                          'Running balance',
                        ].map((h) => (
                          <TableHead scope="col" className="p-2" key={h}>
                            {h}
                          </TableHead>
                        ))}
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {account.data.lines.map((line) => (
                        <TableRow
                          key={line.journalId + '/' + line.lineKey}
                          className="border-t"
                        >
                          {[
                            line.date,
                            <details>
                              <summary>{line.journalNo}</summary>
                              {line.journalId}
                            </details>,
                            line.reference,
                            line.branch ?? '—',
                            line.debit,
                            line.credit,
                            line.runningBalance,
                          ].map((v, i) => (
                            <TableCell className="p-2" key={i}>
                              {v}
                            </TableCell>
                          ))}
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    disabled={!offset}
                    onClick={() => setOffset(Math.max(0, offset - 50))}
                  >
                    Previous lines
                  </Button>
                  <Button
                    variant="outline"
                    disabled={account.data.nextOffset === null}
                    onClick={() => setOffset(account.data!.nextOffset!)}
                  >
                    Next lines
                  </Button>
                </div>
              </div>
            ) : null}
          </>
        ) : null}
      </CardContent>
    </Card>
  );
}
