import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, FileCheck2, Landmark, Scale } from 'lucide-react';

import { PageHeader } from '@/components/shared/PageHeader';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';

import {
  DataTable,
  useServerTable,
  type Column,
} from '@/components/data-table';
import {
  regulatoryApi,
  type RegulatoryLevyAssessmentRecord,
  type RegulatoryObligationRecord,
  type RegulatoryReturnRecord,
} from '../api';

const FILTER_KEYS = ['status'] as const;

function formatJson(value: unknown) {
  return JSON.stringify(value ?? {}, null, 2);
}

export function RegulatoryWorkbenchPage() {
  const queryClient = useQueryClient();
  const [calendarYear, setCalendarYear] = useState(() =>
    String(new Date().getFullYear()),
  );
  const validYear = /^[1-9][0-9]{3}$/.test(calendarYear);
  const calendarTable = useServerTable<
    RegulatoryObligationRecord,
    (typeof FILTER_KEYS)[number]
  >({
    queryKey: ['regulatory', 'calendar'],
    fetcher: (params, signal) => regulatoryApi.listCalendarPage(params, signal),
    filterKeys: FILTER_KEYS,
    defaultSortBy: 'due_at',
    defaultSortOrder: 'ASC',
  });
  const returnsTable = useServerTable<
    RegulatoryReturnRecord,
    (typeof FILTER_KEYS)[number]
  >({
    queryKey: ['regulatory', 'returns'],
    fetcher: (params, signal) => regulatoryApi.listReturnsPage(params, signal),
    filterKeys: FILTER_KEYS,
    defaultSortBy: 'created_at',
  });
  const leviesTable = useServerTable<
    RegulatoryLevyAssessmentRecord,
    (typeof FILTER_KEYS)[number]
  >({
    queryKey: ['regulatory', 'levies'],
    fetcher: (params, signal) =>
      regulatoryApi.listLevyAssessmentsPage(params, signal),
    filterKeys: FILTER_KEYS,
    defaultSortBy: 'created_at',
  });
  const returnRows = returnsTable.rows;
  const authoritiesQuery = useQuery({
    queryKey: ['regulatory', 'authorities'],
    queryFn: regulatoryApi.getAuthorities,
  });

  const [selectedReturnId, setSelectedReturnId] = useState('');
  const [submissionChannel, setSubmissionChannel] = useState('PORTAL');
  const [submissionReference, setSubmissionReference] = useState('');
  const [evidenceDocumentId, setEvidenceDocumentId] = useState('');
  const [ackReference, setAckReference] = useState('');
  const [basis, setBasis] = useState(''),
    [basisDoc, setBasisDoc] = useState('');
  const [ackCode, setAckCode] = useState('');
  const [ackMessage, setAckMessage] = useState('');

  const selectedReturn = useMemo(() => {
    return returnRows.find((record) => record.id === selectedReturnId) ?? null;
  }, [returnRows, selectedReturnId]);

  const returnDetailQuery = useQuery({
    queryKey: ['regulatory', 'return', selectedReturnId],
    queryFn: () => regulatoryApi.getRegulatoryReturn(selectedReturnId),
    enabled: selectedReturnId.length > 0,
  });

  useEffect(() => {
    if (!selectedReturnId && returnRows.length) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setSelectedReturnId(returnRows[0].id);
    }
  }, [returnRows, selectedReturnId]);

  const refreshRegulatoryViews = () => {
    queryClient.invalidateQueries({
      queryKey: ['regulatory', 'calendar'],
    });
    queryClient.invalidateQueries({
      queryKey: ['regulatory', 'returns'],
    });
    queryClient.invalidateQueries({
      queryKey: ['regulatory', 'levies'],
    });
    queryClient.invalidateQueries({
      queryKey: ['regulatory', 'return', selectedReturnId],
    });
  };

  const generateCalendarMutation = useMutation({
    mutationFn: (year: number) =>
      regulatoryApi.generateRegulatoryCalendar(year),
    onSuccess: refreshRegulatoryViews,
  });

  const returnActionMutation = useMutation({
    mutationFn: async (
      action:
        | 'basis'
        | 'validate'
        | 'reconcile'
        | 'submit-review'
        | 'approve'
        | 'correction',
    ) => {
      if (!selectedReturnId) {
        throw new Error('Select a regulatory return first');
      }

      switch (action) {
        case 'basis':
          return regulatoryApi.reportedBasis(selectedReturnId, basis, basisDoc);
        case 'validate':
          return regulatoryApi.validateReturn(selectedReturnId);
        case 'reconcile':
          return regulatoryApi.reconcileReturn(selectedReturnId);
        case 'submit-review':
          return regulatoryApi.submitReturnForReview(selectedReturnId);
        case 'approve':
          return regulatoryApi.approveReturn(selectedReturnId);
        case 'correction':
          return regulatoryApi.createReturnCorrection(selectedReturnId);
      }
    },
    onSuccess: refreshRegulatoryViews,
  });

  const recordSubmissionMutation = useMutation({
    mutationFn: () => {
      if (!selectedReturnId) {
        throw new Error('Select a regulatory return first');
      }

      return regulatoryApi.recordSubmission(selectedReturnId, {
        submission_channel: submissionChannel,
        submission_reference: submissionReference || undefined,
        evidence_document_id: evidenceDocumentId || undefined,
        acknowledgement_reference: ackReference || undefined,
        acknowledgement_code: ackCode || undefined,
        acknowledgement_message: ackMessage || undefined,
      });
    },
    onSuccess: () => {
      refreshRegulatoryViews();
      setSubmissionReference('');
      setEvidenceDocumentId('');
      setAckReference('');
      setAckCode('');
      setAckMessage('');
    },
  });

  const activeReturn = returnDetailQuery.data ?? selectedReturn;

  const calendarColumns: Column<RegulatoryObligationRecord>[] = [
    {
      key: 'obligation',
      header: 'Obligation',
      sortable: true,
      cell: (record) => (
        <div className="space-y-1">
          <p className="font-medium text-slate-900">
            {record.definition?.obligation_name ?? record.obligation_reference}
          </p>
          <p className="text-xs text-slate-500">
            {record.definition?.obligation_code}
          </p>
        </div>
      ),
    },
    {
      key: 'authority',
      header: 'Authority',
      cell: (record) => record.authority?.authority_name ?? '—',
    },
    {
      key: 'period',
      header: 'Period',
      sortable: true,
      cell: (record) => `${record.period_start} to ${record.period_end}`,
    },
    {
      key: 'due_at',
      header: 'Due',
      sortable: true,
      cell: (record) => record.due_at,
    },
    {
      key: 'status',
      header: 'Status',
      sortable: true,
      cell: (record) => <Badge variant="outline">{record.status}</Badge>,
    },
    {
      key: 'days_remaining',
      header: 'Days remaining',
      cell: (record) => record.days_remaining ?? '—',
    },
    {
      key: 'return',
      header: 'Return',
      cell: (record) => record.active_return?.return_no ?? 'Not created',
    },
  ];

  const returnColumns: Column<RegulatoryReturnRecord>[] = [
    {
      key: 'return_no',
      header: 'Return',
      sortable: true,
      cell: (record) => (
        <div className="space-y-1">
          <p
            className={
              record.id === selectedReturnId
                ? 'font-semibold text-blue-700'
                : 'font-medium text-slate-900'
            }
            aria-current={record.id === selectedReturnId ? 'true' : undefined}
          >
            {record.return_no}
          </p>
          <p className="text-xs text-slate-500">
            {record.report_definition_code ??
              record.return_code ??
              'Registered report'}
          </p>
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      sortable: true,
      cell: (record) => record.status,
    },
    {
      key: 'reconciliation',
      header: 'Reconciliation',
      cell: (record) => record.reconciliation_status,
    },
    {
      key: 'due_at',
      header: 'Due date',
      cell: (record) => record.due_at ?? '—',
    },
    {
      key: 'version',
      header: 'Version',
      cell: (record) => record.version_number,
    },
  ];

  const levyColumns: Column<RegulatoryLevyAssessmentRecord>[] = [
    {
      key: 'assessment_no',
      header: 'Assessment',
      sortable: true,
      cell: (assessment) => assessment.assessment_no,
    },
    {
      key: 'status',
      header: 'Status',
      sortable: true,
      cell: (assessment) => assessment.status,
    },
    {
      key: 'assessed_amount',
      header: 'Assessed',
      sortable: true,
      cell: (assessment) =>
        `${assessment.currency_code} ${assessment.assessed_amount}`,
    },
    {
      key: 'paid_amount',
      header: 'Paid',
      sortable: true,
      cell: (assessment) =>
        `${assessment.currency_code} ${assessment.paid_amount}`,
    },
    {
      key: 'outstanding_amount',
      header: 'Outstanding',
      sortable: true,
      cell: (assessment) =>
        `${assessment.currency_code} ${assessment.outstanding_amount}`,
    },
    {
      key: 'reconciliation',
      header: 'Reconciliation',
      cell: (assessment) => assessment.reconciliation_status,
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Regulatory compliance"
        title="Regulatory Compliance"
        description="Monitor obligation periods, review return versions, and keep levy assessments and submission evidence in one company-scoped workspace."
        action={
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (validYear)
                generateCalendarMutation.mutate(Number(calendarYear));
            }}
          >
            <div>
              <Label htmlFor="regulatory-calendar-year">Calendar year</Label>
              <Input
                id="regulatory-calendar-year"
                type="number"
                min={1000}
                max={9999}
                step={1}
                required
                value={calendarYear}
                className="w-28"
                onChange={(event) => setCalendarYear(event.target.value)}
                disabled={generateCalendarMutation.isPending}
              />
            </div>
            <Button
              type="submit"
              variant="outline"
              disabled={!validYear || generateCalendarMutation.isPending}
            >
              <CalendarClock className="mr-2 h-4 w-4" />
              {generateCalendarMutation.isPending
                ? `Generating ${calendarYear}...`
                : 'Generate calendar'}
            </Button>
          </form>
        }
      />
      {generateCalendarMutation.isError && (
        <p role="alert">{generateCalendarMutation.error.message}</p>
      )}
      {generateCalendarMutation.isSuccess && (
        <p role="status">
          Calendar for {generateCalendarMutation.variables} is ready.
        </p>
      )}

      <Tabs defaultValue="calendar" className="space-y-4">
        <TabsList>
          <TabsTrigger value="calendar">Calendar</TabsTrigger>
          <TabsTrigger value="returns">Returns</TabsTrigger>
          <TabsTrigger value="levies">Levies</TabsTrigger>
          <TabsTrigger value="authorities">Authorities</TabsTrigger>
        </TabsList>

        <TabsContent value="calendar">
          <Card className="rounded-xl border-slate-200 shadow-sm">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <CalendarClock className="h-4 w-4 text-blue-600" />
                Obligation Calendar
              </CardTitle>
            </CardHeader>
            <CardContent>
              <DataTable
                {...calendarTable.tableProps}
                columns={calendarColumns}
                searchPlaceholder="Search obligation reference or status"
                showColumnVisibility={false}
              />
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="returns" className="space-y-6">
          <div className="grid gap-6 xl:grid-cols-[minmax(0,1.2fr)_420px]">
            <Card className="rounded-xl border-slate-200 shadow-sm">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <FileCheck2 className="h-4 w-4 text-blue-600" />
                  Regulatory Returns
                </CardTitle>
              </CardHeader>
              <CardContent>
                <DataTable
                  {...returnsTable.tableProps}
                  columns={returnColumns}
                  searchPlaceholder="Search return number or status"
                  onRowClick={(record) => setSelectedReturnId(record.id)}
                  showColumnVisibility={false}
                />
              </CardContent>
            </Card>

            <Card className="rounded-xl border-slate-200 shadow-sm">
              <CardHeader>
                <CardTitle className="text-base">Return Detail</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                {activeReturn ? (
                  <>
                    <div className="grid grid-cols-2 gap-4 text-sm">
                      <div>
                        <p className="text-slate-500">Status</p>
                        <p className="font-medium text-slate-900">
                          {activeReturn.status}
                        </p>
                      </div>
                      <div>
                        <p className="text-slate-500">Reconciliation</p>
                        <p className="font-medium text-slate-900">
                          {activeReturn.reconciliation_status}
                        </p>
                      </div>
                      <div>
                        <p className="text-slate-500">Due date</p>
                        <p className="font-medium text-slate-900">
                          {activeReturn.due_at ??
                            activeReturn.obligation_instance?.due_at ??
                            '—'}
                        </p>
                      </div>
                      <div>
                        <p className="text-slate-500">Source cutoff</p>
                        <p className="font-medium text-slate-900">
                          {activeReturn.source_cutoff_at ?? 'Pending'}
                        </p>
                      </div>
                    </div>

                    {!activeReturn.read_only &&
                      activeReturn.status !== 'APPROVED' && (
                        <div className="grid gap-2 rounded border p-3">
                          <Label htmlFor="reported-basis">
                            Reported financial basis
                          </Label>
                          <Input
                            id="reported-basis"
                            value={basis}
                            onChange={(e) => setBasis(e.target.value)}
                          />
                          <Label htmlFor="basis-document">
                            Supporting company document ID
                          </Label>
                          <Input
                            id="basis-document"
                            value={basisDoc}
                            onChange={(e) => setBasisDoc(e.target.value)}
                          />
                          <Button
                            variant="outline"
                            disabled={
                              !basis ||
                              !basisDoc ||
                              returnActionMutation.isPending
                            }
                            onClick={() => returnActionMutation.mutate('basis')}
                          >
                            Save reported basis
                          </Button>
                        </div>
                      )}
                    {activeReturn.read_only && (
                      <Alert>
                        <AlertTitle>Submitted returns are read-only</AlertTitle>
                        <AlertDescription>
                          This version is locked for editing. Corrections create
                          version N + 1.
                        </AlertDescription>
                      </Alert>
                    )}

                    <div className="grid gap-2 sm:grid-cols-2">
                      <Button
                        variant="outline"
                        disabled={
                          returnActionMutation.isPending ||
                          activeReturn.read_only
                        }
                        onClick={() => returnActionMutation.mutate('validate')}
                      >
                        Validate
                      </Button>
                      <Button
                        variant="outline"
                        disabled={
                          returnActionMutation.isPending ||
                          activeReturn.read_only
                        }
                        onClick={() => returnActionMutation.mutate('reconcile')}
                      >
                        Reconcile
                      </Button>
                      <Button
                        variant="outline"
                        disabled={
                          returnActionMutation.isPending ||
                          activeReturn.read_only
                        }
                        onClick={() =>
                          returnActionMutation.mutate('submit-review')
                        }
                      >
                        Submit for review
                      </Button>
                      <Button
                        variant="outline"
                        disabled={
                          returnActionMutation.isPending ||
                          activeReturn.read_only
                        }
                        onClick={() => returnActionMutation.mutate('approve')}
                      >
                        Approve
                      </Button>
                      <Button
                        className="sm:col-span-2"
                        disabled={returnActionMutation.isPending}
                        onClick={() =>
                          returnActionMutation.mutate('correction')
                        }
                      >
                        Create correction version
                      </Button>
                    </div>

                    <div className="rounded-lg border border-slate-200 p-4">
                      <p className="text-sm font-medium text-slate-900">
                        Submission evidence
                      </p>
                      <div className="mt-4 space-y-3">
                        <div className="space-y-2">
                          <Label htmlFor="submission-channel">
                            Submission channel
                          </Label>
                          <Input
                            id="submission-channel"
                            value={submissionChannel}
                            onChange={(event) =>
                              setSubmissionChannel(event.target.value)
                            }
                            disabled={activeReturn.status !== 'APPROVED'}
                          />
                        </div>
                        <div className="space-y-2">
                          <Label htmlFor="submission-reference">
                            Submission reference
                          </Label>
                          <Input
                            id="submission-reference"
                            value={submissionReference}
                            onChange={(event) =>
                              setSubmissionReference(event.target.value)
                            }
                            disabled={activeReturn.status !== 'APPROVED'}
                          />
                        </div>
                        <div className="space-y-2">
                          <Label htmlFor="evidence-id">
                            Evidence document reference
                          </Label>
                          <Input
                            id="evidence-id"
                            value={evidenceDocumentId}
                            onChange={(event) =>
                              setEvidenceDocumentId(event.target.value)
                            }
                            disabled={activeReturn.status !== 'APPROVED'}
                          />
                        </div>
                        <div className="grid gap-3 sm:grid-cols-2">
                          <div className="space-y-2">
                            <Label htmlFor="ack-reference">
                              Acknowledgement reference
                            </Label>
                            <Input
                              id="ack-reference"
                              value={ackReference}
                              onChange={(event) =>
                                setAckReference(event.target.value)
                              }
                              disabled={activeReturn.status !== 'APPROVED'}
                            />
                          </div>
                          <div className="space-y-2">
                            <Label htmlFor="ack-code">
                              Acknowledgement code
                            </Label>
                            <Input
                              id="ack-code"
                              value={ackCode}
                              onChange={(event) =>
                                setAckCode(event.target.value)
                              }
                              disabled={activeReturn.status !== 'APPROVED'}
                            />
                          </div>
                        </div>
                        <div className="space-y-2">
                          <Label htmlFor="ack-message">
                            Acknowledgement message
                          </Label>
                          <Input
                            id="ack-message"
                            value={ackMessage}
                            onChange={(event) =>
                              setAckMessage(event.target.value)
                            }
                            disabled={activeReturn.status !== 'APPROVED'}
                          />
                        </div>
                        <Button
                          className="w-full"
                          disabled={
                            recordSubmissionMutation.isPending ||
                            activeReturn.status !== 'APPROVED'
                          }
                          onClick={() => recordSubmissionMutation.mutate()}
                        >
                          Record submission
                        </Button>
                        {recordSubmissionMutation.error && (
                          <p role="alert">
                            {recordSubmissionMutation.error.message}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="rounded-lg border border-slate-200 p-4">
                      <p className="text-sm font-medium text-slate-900">
                        Timeline and versions
                      </p>
                      <div className="mt-3 space-y-2">
                        {activeReturn.versions.map((version) => (
                          <div
                            key={version.id}
                            className="flex items-center justify-between text-sm"
                          >
                            <span>
                              {version.return_no} v{version.version_number}
                            </span>
                            <Badge variant="outline">{version.status}</Badge>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="rounded-lg border border-slate-200 p-4">
                      <p className="text-sm font-medium text-slate-900">
                        Validation and reconciliation
                      </p>
                      <pre className="mt-2 overflow-auto text-xs text-slate-600">
                        {formatJson({
                          validation_results: activeReturn.validation_results,
                          reconciliation_summary:
                            activeReturn.reconciliation_summary,
                        })}
                      </pre>
                    </div>

                    <div className="rounded-lg border border-slate-200 p-4">
                      <p className="text-sm font-medium text-slate-900">
                        Submissions
                      </p>
                      <div className="mt-3 space-y-3">
                        {activeReturn.submissions.length > 0 ? (
                          activeReturn.submissions.map((submission) => (
                            <div
                              key={submission.id}
                              className="rounded-lg border border-slate-100 bg-slate-50 p-3 text-sm"
                            >
                              <div className="flex items-center justify-between gap-4">
                                <span className="font-medium text-slate-900">
                                  {submission.submission_no}
                                </span>
                                <Badge variant="outline">
                                  {submission.status}
                                </Badge>
                              </div>
                              <p className="mt-1 text-slate-600">
                                {submission.submission_channel} |{' '}
                                {submission.submitted_at}
                              </p>
                              {(submission.acknowledgement_reference ||
                                submission.acknowledgement_code ||
                                submission.acknowledgement_message) && (
                                <p>
                                  Regulator acknowledgment{' '}
                                  {[
                                    submission.acknowledgement_reference,
                                    submission.acknowledgement_code,
                                    submission.acknowledgement_message,
                                  ]
                                    .filter(Boolean)
                                    .join(' / ')}
                                </p>
                              )}
                              {activeReturn.status === 'SUBMITTED' &&
                                submission.status === 'SUBMITTED' && (
                                  <FilingAcknowledgment
                                    key={submission.id}
                                    returnId={activeReturn.id}
                                    submissionId={submission.id}
                                    refresh={refreshRegulatoryViews}
                                  />
                                )}
                            </div>
                          ))
                        ) : (
                          <p className="text-sm text-slate-500">
                            No submission evidence recorded yet.
                          </p>
                        )}
                      </div>
                    </div>
                  </>
                ) : (
                  <p className="text-sm text-slate-500">
                    Select a return to inspect the lifecycle, evidence,
                    versions, validation, and reconciliation state.
                  </p>
                )}
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="levies">
          <Card className="rounded-xl border-slate-200 shadow-sm">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Scale className="h-4 w-4 text-blue-600" />
                Levy Assessments
              </CardTitle>
            </CardHeader>
            <CardContent>
              <DataTable
                {...leviesTable.tableProps}
                columns={levyColumns}
                searchPlaceholder="Search assessment number or status"
                showColumnVisibility={false}
              />
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="authorities">
          <Card className="rounded-xl border-slate-200 shadow-sm">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Landmark className="h-4 w-4 text-blue-600" />
                Authority Profiles
              </CardTitle>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Authority</TableHead>
                    <TableHead>Type</TableHead>
                    <TableHead>Jurisdiction</TableHead>
                    <TableHead>Registration</TableHead>
                    <TableHead>Submission channel</TableHead>
                    <TableHead>Contact</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(authoritiesQuery.data ?? []).map((authority) => (
                    <TableRow key={authority.id}>
                      <TableCell>
                        <div className="space-y-1">
                          <p className="font-medium text-slate-900">
                            {authority.authority_name}
                          </p>
                          <p className="text-xs text-slate-500">
                            {authority.authority_code}
                          </p>
                        </div>
                      </TableCell>
                      <TableCell>{authority.authority_type}</TableCell>
                      <TableCell>{authority.jurisdiction_code}</TableCell>
                      <TableCell>
                        {authority.registration_reference ?? '—'}
                      </TableCell>
                      <TableCell>
                        {authority.submission_channel ?? '—'}
                      </TableCell>
                      <TableCell>{authority.contact_email ?? '—'}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}

function FilingAcknowledgment({
  returnId,
  submissionId,
  refresh,
}: {
  returnId: string;
  submissionId: string;
  refresh: () => void;
}) {
  const [reference, setReference] = useState('');
  const [code, setCode] = useState('');
  const [message, setMessage] = useState('');
  const send = useMutation({
    mutationFn: () =>
      regulatoryApi.acknowledgeSubmission(returnId, submissionId, {
        acknowledgement_reference: reference.trim() || undefined,
        acknowledgement_code: code.trim() || undefined,
        acknowledgement_message: message.trim() || undefined,
      }),
    onSuccess: refresh,
  });
  return (
    <div className="mt-3 space-y-2">
      <Label htmlFor={'ack-' + submissionId}>
        Regulator acknowledgment reference
      </Label>
      <Input
        id={'ack-' + submissionId}
        value={reference}
        onChange={(e) => setReference(e.target.value)}
      />
      <Label htmlFor={'ack-code-' + submissionId}>
        Regulator acknowledgment code
      </Label>
      <Input
        id={'ack-code-' + submissionId}
        value={code}
        onChange={(e) => setCode(e.target.value)}
      />
      <Label htmlFor={'ack-message-' + submissionId}>
        Regulator acknowledgment message
      </Label>
      <Input
        id={'ack-message-' + submissionId}
        value={message}
        onChange={(e) => setMessage(e.target.value)}
      />
      <Button
        disabled={
          send.isPending || !(reference.trim() || code.trim() || message.trim())
        }
        onClick={() => send.mutate()}
      >
        Record later acknowledgment
      </Button>
      {send.error && <p role="alert">{send.error.message}</p>}
    </div>
  );
}
