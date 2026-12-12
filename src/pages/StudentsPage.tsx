import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  ArrowDownUp,
  ArrowRight,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Pencil,
  Phone,
  Search,
  ShieldCheck,
  ShieldX,
  UserPlus,
} from 'lucide-react';
import { api } from '@/api/endpoints';
import type { ConsentStatus, StudentSummary } from '@/api/types';
import { formatDate, formatINR } from '@/lib/formatters';
import { hasPermission } from '@/lib/rbac';
import { useAppStore } from '@/store/appStore';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { TableSkeleton } from '@/components/ui/skeleton';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { useToast } from '@/components/ui/toast';

interface StudentFormState {
  studentId?: string;
  guardianId?: string;
  name: string;
  admissionNumber: string;
  className: string;
  section: string;
  guardianName: string;
  guardianPhone: string;
  guardianEmail: string;
  relationship: string;
  consentStatus: ConsentStatus;
}

const EMPTY_FORM: StudentFormState = {
  name: '',
  admissionNumber: '',
  className: 'Grade 8',
  section: 'A',
  guardianName: '',
  guardianPhone: '',
  guardianEmail: '',
  relationship: 'parent',
  consentStatus: 'granted',
};

export function StudentsPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const { user, role, schoolId } = useAppStore();
  const { toast } = useToast();

  const canCreateStudent =
    hasPermission(role, 'students.create') && hasPermission(role, 'consent.manage');
  const canEditStudent =
    hasPermission(role, 'students.update') && hasPermission(role, 'consent.manage');

  const [modalOpen, setModalOpen] = useState(false);
  const [formState, setFormState] = useState<StudentFormState>(EMPTY_FORM);

  const [search, setSearch] = useState(searchParams.get('search') ?? '');
  const [grade, setGrade] = useState<string>('all');
  const [section, setSection] = useState<string>('all');
  const [consentFilter, setConsentFilter] = useState<string>('all');
  const [contactHealth, setContactHealth] = useState<string>('all');
  const [sortBy, setSortBy] = useState<'name' | 'grade' | 'admissionNumber'>('name');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [page, setPage] = useState(1);
  const pageSize = 15;

  useEffect(() => {
    const q = searchParams.get('search');
    if (q !== null) setSearch(q);
  }, [searchParams]);

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: [
      'students',
      schoolId,
      search,
      grade,
      section,
      consentFilter,
      contactHealth,
      sortBy,
      sortDir,
      page,
    ],
    queryFn: () =>
      api.getStudents({
        schoolId,
        search,
        grade,
        section,
        consentStatus: consentFilter,
        contactHealth,
        sortBy,
        sortDir,
        page,
        pageSize,
      }),
  });

  const saveStudentMutation = useMutation({
    mutationFn: () =>
      api.upsertStudentAndGuardian(
        formState,
        { userId: user.id, userName: user.name, userRole: role, userEmail: user.email },
        schoolId
      ),
    onSuccess: () => {
      const isEdit = Boolean(formState.studentId);
      setModalOpen(false);
      setFormState(EMPTY_FORM);
      void queryClient.invalidateQueries({ queryKey: ['students', schoolId] });
      void queryClient.invalidateQueries({ queryKey: ['fee-ledger', schoolId] });
      void queryClient.invalidateQueries({ queryKey: ['audit-logs'] });
      toast({
        variant: 'success',
        title: isEdit ? 'Student & Consent Updated' : 'Admission & Consent Saved',
        description: 'Student, guardian contact, and communication consent recorded.',
      });
    },
    onError: (err) => {
      toast({
        variant: 'error',
        title: 'Failed to Save Student',
        description: err instanceof Error ? err.message : 'Unable to save student record.',
      });
    },
  });

  const openCreateModal = () => {
    setFormState(EMPTY_FORM);
    setModalOpen(true);
  };

  const openEditModal = (st: StudentSummary) => {
    setFormState({
      studentId: st.id,
      guardianId: st.guardianId,
      name: st.name,
      admissionNumber: st.admissionNumber,
      className: st.grade > 0 ? `Grade ${st.grade}` : 'Grade 1',
      section: st.section || 'A',
      guardianName: st.guardianName === '—' ? '' : st.guardianName,
      guardianPhone: st.guardianPhone ?? '',
      guardianEmail: st.guardianEmail ?? '',
      relationship: st.guardianRelation ?? 'parent',
      consentStatus: st.consentStatus,
    });
    setModalOpen(true);
  };

  const toggleSort = (col: typeof sortBy) => {
    if (sortBy === col) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(col);
      setSortDir('asc');
    }
    setPage(1);
  };

  const items = data?.items ?? [];
  const total = data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const summary = data?.consentSummary;
  const totalUnfilteredCount = summary
    ? summary.granted + summary.pending + summary.revoked
    : total;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-serif text-2xl font-semibold text-[#0B1F3A]">
            Student &amp; Guardian Consent Directory
          </h1>
          <p className="mt-0.5 text-xs text-slate-500">
            {total} student(s) · Guardian contact verification, WhatsApp reminder consent &amp; student profiles
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canCreateStudent && (
            <Button variant="gold" size="sm" onClick={openCreateModal}>
              <UserPlus className="h-3.5 w-3.5" />
              Add Student &amp; Consent
            </Button>
          )}
          <Button variant="outline" size="sm" asChild>
            <Link to="/fees">
              Open Fee Ledger
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </Button>
        </div>
      </div>

      {/* Directory & Consent KPI Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-slate-500">Enrolled Students</p>
            <p className="font-kpi mt-1 text-xl font-semibold tabular-nums text-[#0B1F3A]">
              {totalUnfilteredCount}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-slate-500">WhatsApp Consent Granted</p>
            <p className="font-kpi mt-1 text-xl font-semibold tabular-nums text-[#0F766E]">
              {summary?.granted ?? 0}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-slate-500">Revoked / Pending Consent</p>
            <p className="font-kpi mt-1 text-xl font-semibold tabular-nums text-rose-600">
              {(summary?.revoked ?? 0) + (summary?.pending ?? 0)}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-slate-500">Invalid / Missing Phone</p>
            <p className="font-kpi mt-1 text-xl font-semibold tabular-nums text-[#9A7838]">
              {summary?.invalidContact ?? 0}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Filters */}
      <Card>
        <CardContent className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 lg:grid-cols-6">
          <div className="relative lg:col-span-2">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <Input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search student, admission no., guardian, phone..."
              className="pl-8 text-xs"
            />
          </div>

          <Select
            value={grade}
            onValueChange={(v) => {
              setGrade(v);
              setPage(1);
            }}
          >
            <SelectTrigger className="text-xs">
              <SelectValue placeholder="All Grades" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Grades</SelectItem>
              {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((g) => (
                <SelectItem key={g} value={String(g)}>
                  Grade {g}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select
            value={section}
            onValueChange={(v) => {
              setSection(v);
              setPage(1);
            }}
          >
            <SelectTrigger className="text-xs">
              <SelectValue placeholder="All Sections" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Sections</SelectItem>
              <SelectItem value="A">Section A</SelectItem>
              <SelectItem value="B">Section B</SelectItem>
              <SelectItem value="C">Section C</SelectItem>
            </SelectContent>
          </Select>

          <Select
            value={consentFilter}
            onValueChange={(v) => {
              setConsentFilter(v);
              setPage(1);
            }}
          >
            <SelectTrigger className="text-xs">
              <SelectValue placeholder="All Consent" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Consent</SelectItem>
              <SelectItem value="granted">Consent Granted</SelectItem>
              <SelectItem value="pending">Consent Pending</SelectItem>
              <SelectItem value="revoked">Consent Revoked</SelectItem>
            </SelectContent>
          </Select>

          <Select
            value={contactHealth}
            onValueChange={(v) => {
              setContactHealth(v);
              setPage(1);
            }}
          >
            <SelectTrigger className="text-xs">
              <SelectValue placeholder="All Contacts" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Contacts</SelectItem>
              <SelectItem value="valid">Valid Phone (+91)</SelectItem>
              <SelectItem value="invalid">Invalid / Missing Phone</SelectItem>
            </SelectContent>
          </Select>
        </CardContent>
      </Card>

      {/* Directory Table */}
      <Card>
        {isLoading ? (
          <TableSkeleton rows={8} />
        ) : isError ? (
          <div className="p-4">
            <ErrorState
              title="Failed to load Student & Consent Directory"
              message={error instanceof Error ? error.message : undefined}
              onRetry={() => refetch()}
            />
          </div>
        ) : items.length === 0 ? (
          <div className="p-4">
            <EmptyState
              title="No matching students"
              description="Adjust your grade, section, consent, or contact health filters."
              action={
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setSearch('');
                    setGrade('all');
                    setSection('all');
                    setConsentFilter('all');
                    setContactHealth('all');
                  }}
                >
                  Reset Filters
                </Button>
              }
            />
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-[#F5F7FA]/70 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    <th className="px-4 py-3">
                      <button
                        type="button"
                        onClick={() => toggleSort('admissionNumber')}
                        className="inline-flex items-center gap-1 hover:text-[#0B1F3A]"
                      >
                        Adm No. <ArrowDownUp className="h-3 w-3" />
                      </button>
                    </th>
                    <th className="px-3 py-3">
                      <button
                        type="button"
                        onClick={() => toggleSort('name')}
                        className="inline-flex items-center gap-1 hover:text-[#0B1F3A]"
                      >
                        Student <ArrowDownUp className="h-3 w-3" />
                      </button>
                    </th>
                    <th className="px-3 py-3">
                      <button
                        type="button"
                        onClick={() => toggleSort('grade')}
                        className="inline-flex items-center gap-1 hover:text-[#0B1F3A]"
                      >
                        Class <ArrowDownUp className="h-3 w-3" />
                      </button>
                    </th>
                    <th className="px-3 py-3">Guardian</th>
                    <th className="px-3 py-3">Contact &amp; Validity</th>
                    <th className="px-3 py-3">WhatsApp Consent</th>
                    <th className="px-3 py-3 text-right">Fee Balance</th>
                    <th className="px-3 py-3">Last Reminder</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {items.map((st) => (
                    <tr
                      key={st.id}
                      onClick={() => navigate(`/students/${st.id}`)}
                      className="cursor-pointer transition-colors hover:bg-[#F6EFE2]/35"
                    >
                      <td className="px-4 py-3 font-mono text-[11px] text-slate-600">
                        {st.admissionNumber}
                      </td>
                      <td className="px-3 py-3 font-semibold text-[#0B1F3A]">{st.name}</td>
                      <td className="px-3 py-3 text-slate-600">
                        Gr {st.grade || '—'}-{st.section}
                      </td>
                      <td className="px-3 py-3">
                        <p className="font-medium text-slate-800">{st.guardianName}</p>
                        <p className="text-[11px] capitalize text-slate-400">
                          {st.guardianRelation || 'Guardian'}
                        </p>
                      </td>
                      <td className="px-3 py-3">
                        <div className="flex items-center gap-1.5">
                          <Phone className="h-3 w-3 text-slate-400" />
                          <span className="font-mono text-[11px] text-slate-700">
                            {st.guardianPhone || 'Missing'}
                          </span>
                          {st.isContactValid ? (
                            <span title="Valid E.164 phone">
                              <CheckCircle2 className="h-3.5 w-3.5 text-[#0F766E]" />
                            </span>
                          ) : (
                            <span title="Invalid or missing phone number">
                              <AlertCircle className="h-3.5 w-3.5 text-rose-500" />
                            </span>
                          )}
                        </div>
                        {st.guardianEmail && (
                          <p className="mt-0.5 text-[11px] text-slate-400">{st.guardianEmail}</p>
                        )}
                      </td>
                      <td className="px-3 py-3">
                        {st.consentStatus === 'granted' && (
                          <Badge variant="teal" className="gap-1">
                            <ShieldCheck className="h-3 w-3" /> Granted
                          </Badge>
                        )}
                        {st.consentStatus === 'pending' && (
                          <Badge variant="amber" className="gap-1">
                            <Clock className="h-3 w-3" /> Pending
                          </Badge>
                        )}
                        {st.consentStatus === 'revoked' && (
                          <Badge variant="rose" className="gap-1">
                            <ShieldX className="h-3 w-3" /> Revoked
                          </Badge>
                        )}
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums">
                        {st.outstandingBalance > 0 ? (
                          <span className="font-semibold text-[#0B1F3A]">
                            {formatINR(st.outstandingBalance)}
                          </span>
                        ) : (
                          <Badge variant="teal">Settled</Badge>
                        )}
                      </td>
                      <td className="px-3 py-3 text-[11px] text-slate-500">
                        {st.lastReminderSentAt ? formatDate(st.lastReminderSentAt) : '—'}
                      </td>
                      <td
                        className="px-4 py-3 text-right"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="inline-flex items-center gap-1.5">
                          {canEditStudent && (
                            <Button
                              variant="outline"
                              size="sm"
                              className="h-7 px-2 text-[11px]"
                              onClick={() => openEditModal(st)}
                            >
                              <Pencil className="h-3 w-3" />
                              Edit
                            </Button>
                          )}
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-7 px-2 text-[11px] text-[#9A7838] hover:text-[#0B1F3A]"
                            onClick={() => navigate(`/students/${st.id}`)}
                          >
                            Profile →
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Pagination */}
            <div className="flex items-center justify-between border-t border-slate-100 px-4 py-3 text-xs text-slate-500">
              <span>
                Showing {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, total)} of{' '}
                <strong className="text-[#0B1F3A]">{total}</strong> students
              </span>
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  <ChevronLeft className="h-3.5 w-3.5" /> Prev
                </Button>
                <span className="tabular-nums">
                  Page {page} / {totalPages}
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                >
                  Next <ChevronRight className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
          </>
        )}
      </Card>

      {/* School Admin: Add / Edit Student, Guardian & Communication Consent Modal */}
      <Dialog open={modalOpen} onOpenChange={setModalOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {formState.studentId
                ? 'Edit Student & Guardian Consent'
                : 'New Student Admission & Consent Record'}
            </DialogTitle>
            <DialogDescription>
              School Admin operational workflow: enroll or update student, guardian contact, and fee communication consent.
            </DialogDescription>
          </DialogHeader>
          <form
            className="space-y-3 text-xs"
            onSubmit={(e) => {
              e.preventDefault();
              saveStudentMutation.mutate();
            }}
          >
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block font-medium text-[#0B1F3A]">Admission Number *</label>
                <Input
                  required
                  value={formState.admissionNumber}
                  onChange={(e) =>
                    setFormState((p) => ({ ...p, admissionNumber: e.target.value }))
                  }
                  placeholder="GIS-2026-0999"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-[#0B1F3A]">Student Full Name *</label>
                <Input
                  required
                  value={formState.name}
                  onChange={(e) => setFormState((p) => ({ ...p, name: e.target.value }))}
                  placeholder="Aarav Verma"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-[#0B1F3A]">Class / Grade *</label>
                <Input
                  required
                  value={formState.className}
                  onChange={(e) => setFormState((p) => ({ ...p, className: e.target.value }))}
                  placeholder="Grade 8"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-[#0B1F3A]">Section *</label>
                <Input
                  required
                  value={formState.section}
                  onChange={(e) => setFormState((p) => ({ ...p, section: e.target.value }))}
                  placeholder="A"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-[#0B1F3A]">Guardian Name</label>
                <Input
                  value={formState.guardianName}
                  onChange={(e) =>
                    setFormState((p) => ({ ...p, guardianName: e.target.value }))
                  }
                  placeholder="Rajesh Verma"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-[#0B1F3A]">
                  Guardian Phone (+91...)
                </label>
                <Input
                  value={formState.guardianPhone}
                  onChange={(e) =>
                    setFormState((p) => ({ ...p, guardianPhone: e.target.value }))
                  }
                  placeholder="+919848011223"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-[#0B1F3A]">Guardian Email</label>
                <Input
                  type="email"
                  value={formState.guardianEmail}
                  onChange={(e) =>
                    setFormState((p) => ({ ...p, guardianEmail: e.target.value }))
                  }
                  placeholder="parent@example.in"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-[#0B1F3A]">WhatsApp Consent</label>
                <Select
                  value={formState.consentStatus}
                  onValueChange={(v) =>
                    setFormState((p) => ({ ...p, consentStatus: v as ConsentStatus }))
                  }
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="granted">GRANTED (Allowed)</SelectItem>
                    <SelectItem value="pending">PENDING</SelectItem>
                    <SelectItem value="revoked">REVOKED (Opted Out)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setModalOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant="gold"
                size="sm"
                disabled={saveStudentMutation.isPending}
              >
                {saveStudentMutation.isPending ? 'Saving...' : 'Save Student & Consent'}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
