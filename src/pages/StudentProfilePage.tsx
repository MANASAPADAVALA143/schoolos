import React, { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowLeft,
  BellRing,
  CheckCircle2,
  CreditCard,
  FileText,
  Mail,
  Phone,
  ShieldCheck,
} from 'lucide-react';
import { api } from '@/api/endpoints';
import { useWorkflowPolling } from '@/hooks/useWorkflowPolling';
import { formatDate, formatINR } from '@/lib/formatters';
import { hasPermission } from '@/lib/rbac';
import { useAppStore } from '@/store/appStore';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { PageSkeleton } from '@/components/ui/skeleton';
import { ErrorState } from '@/components/ui/states';
import { useToast } from '@/components/ui/toast';

export function StudentProfilePage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user, role, schoolId, school } = useAppStore();
  const canRequestStudentReminder = hasPermission(role, 'reminders.prepare');
  const { toast } = useToast();
  const [reminderRunId, setReminderRunId] = useState<string | null>(null);

  const { data: student, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['student', schoolId, id],
    queryFn: () => api.getStudentById(id!, schoolId),
    enabled: Boolean(id),
  });

  useWorkflowPolling(reminderRunId, {
    onSuccess: () => {
      setReminderRunId(null);
      toast({
        variant: 'success',
        title: 'Reminder Prepared for Approval',
        description: 'Opening Reminder Centre to review and approve.',
      });
      navigate('/reminders');
    },
    onError: () => {
      setReminderRunId(null);
    },
  });

  const reminderMutation = useMutation({
    mutationFn: () =>
      api.previewReminders(
        [student!.id],
        { userId: user.id, userName: user.name, userRole: role, userEmail: user.email },
        schoolId
      ),
    onSuccess: (res) => {
      if (res.created) {
        const created = res.created[0];
        if (created?.status === 'blocked') {
          toast({
            variant: 'error',
            title: 'Reminder Blocked by Guardrails',
            description: created.blockReason ?? 'Consent or contact validation failed.',
          });
        } else {
          toast({
            variant: 'success',
            title: 'Reminder Prepared for Approval',
            description: 'Opening Reminder Centre to review and approve.',
          });
        }
        navigate('/reminders');
        return;
      }
      setReminderRunId(res.runId);
      toast({
        variant: 'info',
        title: 'Generating Reminder Preview (WF04)',
        description: 'Validating guardian consent and contact before staging...',
      });
    },
    onError: (err) => {
      toast({
        variant: 'error',
        title: 'Unable to prepare reminder',
        description: err instanceof Error ? err.message : 'Unknown error',
      });
    },
  });

  if (isLoading) return <PageSkeleton />;
  if (isError || !student) {
    return (
      <ErrorState
        title="Unable to load Student Profile"
        message={error instanceof Error ? error.message : undefined}
        onRetry={() => refetch()}
      />
    );
  }

  const alreadySentRecently = Boolean(student.lastReminderSentAt);
  const canSendReminder =
    student.outstandingBalance > 0 &&
    student.consentStatus === 'granted' &&
    student.isContactValid &&
    !alreadySentRecently;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <Button variant="outline" size="sm" onClick={() => navigate('/students')}>
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Register
        </Button>
      </div>

      {/* Student Header Card */}
      <Card className="border-t-2 border-t-[#C9A96E]">
        <CardContent className="flex flex-col gap-5 p-6 lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="font-serif text-2xl font-semibold text-[#0B1F3A]">{student.name}</h1>
              <Badge variant="gold">{student.admissionNumber}</Badge>
              <Badge variant="default">
                Grade {student.grade} · Section {student.section}
              </Badge>
              {student.status === 'paid' && <Badge variant="teal">Paid in Full</Badge>}
              {student.status === 'partial' && <Badge variant="amber">Partial Payment</Badge>}
              {student.status === 'overdue' && <Badge variant="rose">Overdue</Badge>}
            </div>

            <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs text-slate-600">
              <span>
                Guardian: <strong className="text-[#0B1F3A]">{student.guardian.name}</strong> (
                {student.guardian.relation})
              </span>
              <span className="inline-flex items-center gap-1">
                <Phone className="h-3.5 w-3.5 text-slate-400" />
                {student.guardian.contact}
                {!student.isContactValid && (
                  <Badge variant="rose" className="ml-1">
                    Invalid Mobile
                  </Badge>
                )}
              </span>
              {student.guardian.email && (
                <span className="inline-flex items-center gap-1">
                  <Mail className="h-3.5 w-3.5 text-slate-400" />
                  {student.guardian.email}
                </span>
              )}
              <span className="inline-flex items-center gap-1">
                <ShieldCheck className="h-3.5 w-3.5 text-slate-400" />
                Consent:{' '}
                <Badge
                  variant={
                    student.consentStatus === 'granted'
                      ? 'teal'
                      : student.consentStatus === 'pending'
                        ? 'amber'
                        : 'rose'
                  }
                >
                  {student.consentStatus}
                </Badge>
              </span>
            </div>
          </div>

          <div className="flex flex-col items-start gap-2 sm:items-end">
            {canRequestStudentReminder ? (
              <Button
                variant={canSendReminder ? 'gold' : 'outline'}
                disabled={
                  reminderMutation.isPending ||
                  Boolean(reminderRunId) ||
                  student.outstandingBalance === 0 ||
                  alreadySentRecently
                }
                onClick={() => reminderMutation.mutate()}
              >
                <BellRing className="h-4 w-4" />
                {reminderRunId
                  ? 'Staging Preview...'
                  : alreadySentRecently
                    ? `Already sent on ${formatDate(student.lastReminderSentAt)}`
                    : 'Send Reminder'}
              </Button>
            ) : (
              <Badge variant="gold">PRINCIPAL · View Only Profile</Badge>
            )}
            {student.outstandingBalance > 0 && (!student.isContactValid || student.consentStatus !== 'granted') && (
              <p className="flex items-center gap-1 text-[11px] text-rose-600">
                <AlertTriangle className="h-3 w-3" />
                {!student.isContactValid
                  ? 'Invalid phone: reminder will be blocked'
                  : `Consent is ${student.consentStatus}: reminder will be blocked`}
              </p>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Balance Summary */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-slate-500">Total Fee Demand</p>
            <p className="font-kpi mt-1 text-2xl font-semibold tabular-nums text-[#0B1F3A]">
              {formatINR(student.totalDemand)}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-slate-500">Total Paid</p>
            <p className="font-kpi mt-1 text-2xl font-semibold tabular-nums text-[#0F766E]">
              {formatINR(student.totalPaid)}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-slate-500">Outstanding Balance</p>
            <p className="font-kpi mt-1 text-2xl font-semibold tabular-nums text-[#9A7838]">
              {formatINR(student.outstandingBalance)}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-slate-500">Max Overdue Age</p>
            <p className="font-kpi mt-1 text-2xl font-semibold tabular-nums text-rose-700">
              {student.maxOverdueDays > 0 ? `${student.maxOverdueDays} Days` : '0 Days'}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Invoices + Payment History */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Invoices */}
        <Card className="lg:col-span-7">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <FileText className="h-4 w-4 text-[#C9A96E]" />
              Fee Invoices &amp; Line Items
            </CardTitle>
            <CardDescription>{student.invoices.length} invoice(s) · {school.academicYear}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {student.invoices.length === 0 ? (
              <p className="py-8 text-center text-xs text-slate-500">
                No fee invoices recorded for this student yet.
              </p>
            ) : (
            student.invoices.map((inv) => (
              <div
                key={inv.id}
                className="rounded-xl border border-slate-200 bg-[#F5F7FA]/50 p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
                  <div>
                    <p className="text-xs font-semibold text-[#0B1F3A]">
                      {inv.invoiceNumber} · {inv.termLabel}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      Due Date: {formatDate(inv.dueDate)}
                      {inv.overdueDays > 0 && ` · ${inv.overdueDays} days overdue`}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {inv.status === 'paid' && <Badge variant="teal">Paid</Badge>}
                    {inv.status === 'partial' && <Badge variant="amber">Partial</Badge>}
                    {(inv.status === 'overdue' || inv.status === 'unpaid') && (
                      <Badge variant="rose">{inv.status === 'unpaid' ? 'Unpaid' : 'Overdue'}</Badge>
                    )}
                  </div>
                </div>

                <div className="mt-3 space-y-1.5">
                  {inv.items.map((item) => (
                    <div key={item.id} className="flex items-center justify-between text-xs">
                      <span className="text-slate-600">{item.categoryName} Fee</span>
                      <span className="tabular-nums text-[#0B1F3A]">{formatINR(item.amount)}</span>
                    </div>
                  ))}
                </div>

                <div className="mt-3 flex items-center justify-between border-t border-slate-200 pt-2.5 text-xs font-semibold">
                  <span className="text-slate-600">
                    Paid: <span className="text-[#0F766E] tabular-nums">{formatINR(inv.paidAmount)}</span>
                  </span>
                  <span className="text-[#0B1F3A] tabular-nums">
                    Balance: {formatINR(inv.outstandingAmount)}
                  </span>
                </div>
              </div>
            ))
            )}
          </CardContent>
        </Card>

        {/* Payment History Timeline */}
        <Card className="lg:col-span-5">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <CreditCard className="h-4 w-4 text-[#14B8A6]" />
              Payment History Timeline
            </CardTitle>
            <CardDescription>Verified bank receipts &amp; invoice allocations</CardDescription>
          </CardHeader>
            <CardContent>
              {student.payments.length === 0 ? (
                <p className="py-8 text-center text-xs text-slate-500">
                  No verified payments recorded yet.
                </p>
            ) : (
              <div className="relative space-y-4 pl-5 before:absolute before:left-2 before:top-2 before:bottom-2 before:w-px before:bg-slate-200">
                {student.payments.map((pay) => (
                  <div key={pay.id} className="relative rounded-xl border border-slate-100 bg-white p-3.5 shadow-sm">
                    <span className="absolute -left-[18px] top-4 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-teal-500 text-white">
                      <CheckCircle2 className="h-2.5 w-2.5" />
                    </span>
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold tabular-nums text-[#0F766E]">
                        {formatINR(pay.amount)}
                      </span>
                      <Badge variant="default">{pay.mode}</Badge>
                    </div>
                    <p className="mt-1 font-mono text-[11px] text-slate-500">
                      Ref: {pay.transactionReference}
                    </p>
                    <p className="mt-0.5 text-[11px] text-slate-400">
                      {formatDate(pay.paymentDate)} ·{' '}
                      {pay.allocations.length > 0
                        ? `Allocated to ${pay.allocations.map((a) => a.invoiceNumber).join(', ')}`
                        : 'Verified receipt'}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
