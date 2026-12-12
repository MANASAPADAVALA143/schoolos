import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Building2,
  Bus,
  CalendarClock,
  Check,
  CheckCircle2,
  Edit3,
  Eye,
  FileCheck2,
  Fuel,
  Gauge,
  Loader2,
  MapPin,
  Play,
  Plus,
  ShieldAlert,
  User,
  Wrench,
  X,
} from 'lucide-react';
import { operationsApi } from '@/api/operationsApi';
import type { MaintenanceRequestItem, VehicleItem } from '@/api/types';
import { useWorkflowRunTracker } from '@/hooks/useWorkflowRunTracker';
import { formatDate, formatDateTime, formatINR } from '@/lib/formatters';
import { hasPermission } from '@/lib/rbac';
import { useAppStore } from '@/store/appStore';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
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
import { PageSkeleton } from '@/components/ui/skeleton';
import { EmptyState, ErrorState } from '@/components/ui/states';
import { useToast } from '@/components/ui/toast';

export function TransportPage() {
  const queryClient = useQueryClient();
  const { user, role, schoolId } = useAppStore();
  const { toast } = useToast();

  const canManageTransport = hasPermission(role, 'transport.manage');
  const canApproveMaintenance = hasPermission(role, 'maintenance.approve');
  const canApproveHighPriority = hasPermission(role, 'maintenance.approve_high');

  // WF05 Report Issue State
  const [issueModalOpen, setIssueModalOpen] = useState(false);
  const [regNumber, setRegNumber] = useState('');
  const [issueCategory, setIssueCategory] = useState('brake_system');
  const [description, setDescription] = useState('');
  const [priority, setPriority] = useState<'low' | 'normal' | 'medium' | 'high' | 'critical'>('normal');
  const [estimatedCost, setEstimatedCost] = useState('12500');
  const [estimatedDowntime, setEstimatedDowntime] = useState('4');
  const [wf05RunId, setWf05RunId] = useState<string | null>(null);

  // Add / Edit Vehicle State
  const [vehicleModalOpen, setVehicleModalOpen] = useState(false);
  const [editingVehicle, setEditingVehicle] = useState<VehicleItem | null>(null);
  const [vehCampusId, setVehCampusId] = useState('none');
  const [vehReg, setVehReg] = useState('');
  const [vehType, setVehType] = useState('42-Seater School Bus');
  const [vehCap, setVehCap] = useState('42');
  const [vehRoute, setVehRoute] = useState('');
  const [vehDriver, setVehDriver] = useState('');
  const [vehOdo, setVehOdo] = useState('0');
  const [vehStatus, setVehStatus] = useState<'available' | 'maintenance' | 'inactive'>('available');

  // Vehicle Detail & Fuel Log Drawer/Modal State
  const [detailVehicle, setDetailVehicle] = useState<VehicleItem | null>(null);
  const [fuelDate, setFuelDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [fuelLitres, setFuelLitres] = useState('45');
  const [fuelCost, setFuelCost] = useState('4275');
  const [fuelOdo, setFuelOdo] = useState('');

  // Compliance Document Add / Renew Modal State
  const [docModalVehicle, setDocModalVehicle] = useState<VehicleItem | null>(null);
  const [docType, setDocType] = useState<'insurance' | 'fitness' | 'permit' | 'pollution'>('insurance');
  const [docRefNumber, setDocRefNumber] = useState('');
  const [docExpiryDate, setDocExpiryDate] = useState(() =>
    new Date(Date.now() + 365 * 86400_000).toISOString().slice(0, 10)
  );

  // Add Maintenance Schedule State
  const [schedModalOpen, setSchedModalOpen] = useState(false);
  const [schedVehicleId, setSchedVehicleId] = useState('');
  const [schedServiceType, setSchedServiceType] = useState('Periodic 10,000 km Service');
  const [schedVendor, setSchedVendor] = useState('');
  const [schedDueDate, setSchedDueDate] = useState(() =>
    new Date(Date.now() + 14 * 86400_000).toISOString().slice(0, 10)
  );
  const [schedDueOdo, setSchedDueOdo] = useState('');
  const [schedEstCost, setSchedEstCost] = useState('8500');

  // Maintenance Complete / Reject Modals
  const [completeTarget, setCompleteTarget] = useState<MaintenanceRequestItem | null>(null);
  const [actualCostStr, setActualCostStr] = useState('');
  const [completionOdoStr, setCompletionOdoStr] = useState('');
  const [completionDateStr, setCompletionDateStr] = useState(() =>
    new Date().toISOString().slice(0, 10)
  );
  const [rejectTarget, setRejectTarget] = useState<MaintenanceRequestItem | null>(null);
  const [rejectComment, setRejectComment] = useState('Deferred / duplicate request');

  const actor = { userId: user.id, userName: user.name, userRole: role, userEmail: user.email };

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['transport', schoolId],
    queryFn: () => operationsApi.getTransportFleet(schoolId),
  });

  const wf05Tracker = useWorkflowRunTracker(wf05RunId, {
    onSuccess: () => {
      setWf05RunId(null);
      setIssueModalOpen(false);
      setDescription('');
      void queryClient.invalidateQueries({ queryKey: ['transport', schoolId] });
      void queryClient.invalidateQueries({ queryKey: ['command-center'] });
    },
    onError: () => setWf05RunId(null),
  });

  const selectedIssueVehicle = useMemo(
    () =>
      data?.vehicles.find((v) => v.registrationNumber === regNumber) ??
      data?.vehicles[0] ??
      null,
    [data?.vehicles, regNumber]
  );

  const activeDetailVehicle = useMemo(() => {
    if (!detailVehicle) return null;
    return data?.vehicles.find((v) => v.id === detailVehicle.id) ?? detailVehicle;
  }, [data?.vehicles, detailVehicle]);

  const duplicateOpenIssue = useMemo(() => {
    if (!data || !selectedIssueVehicle) return null;
    const catNorm = issueCategory.trim().toLowerCase();
    const descNorm = description.trim().toLowerCase();
    return (
      data.maintenanceRequests.find(
        (m) =>
          m.vehicleId === selectedIssueVehicle.id &&
          ['submitted', 'approved', 'in_progress', 'open'].includes(m.status.toLowerCase()) &&
          ((catNorm && m.issueCategory.trim().toLowerCase() === catNorm) ||
            (descNorm.length >= 4 && m.description.trim().toLowerCase() === descNorm))
      ) ?? null
    );
  }, [data, selectedIssueVehicle, issueCategory, description]);

  const reportMutation = useMutation({
    mutationFn: () => {
      if (!selectedIssueVehicle) {
        throw new Error('Select a valid vehicle before submitting.');
      }
      return operationsApi.submitMaintenanceRequest(
        {
          vehicleId: selectedIssueVehicle.id,
          registrationNumber: selectedIssueVehicle.registrationNumber,
          issueCategory,
          description,
          priority,
          estimatedCost: Number(estimatedCost) || 0,
          estimatedDowntimeHours: Number(estimatedDowntime) || 4,
        },
        actor,
        schoolId
      );
    },
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ['transport', schoolId] });
      void queryClient.invalidateQueries({ queryKey: ['command-center'] });
      void queryClient.invalidateQueries({ queryKey: ['audit-logs'] });
      if (res.wf05RunId) {
        setWf05RunId(res.wf05RunId);
        toast({
          variant: 'info',
          title: 'Maintenance Request Saved & Routed (WF05)',
          description: 'Inserted maintenance_requests row and dispatched WF05 approval router.',
        });
      } else {
        setIssueModalOpen(false);
        setDescription('');
        toast({
          variant: 'success',
          title: 'Maintenance Request Saved',
          description: res.wf05Warning
            ? `Saved in Supabase (WF05 notice: ${res.wf05Warning}).`
            : 'Maintenance request logged in queue.',
        });
      }
    },
    onError: (err) => {
      toast({
        variant: 'error',
        title: 'Maintenance Submission Blocked',
        description: err instanceof Error ? err.message : 'Unable to submit vehicle issue.',
      });
    },
  });

  const saveVehicleMutation = useMutation({
    mutationFn: () => {
      const campusId = vehCampusId !== 'none' ? vehCampusId : null;
      if (editingVehicle) {
        return operationsApi.updateVehicle(
          editingVehicle.id,
          {
            campusId,
            vehicleType: vehType,
            capacity: Number(vehCap) || editingVehicle.capacity,
            routeName: vehRoute,
            driverName: vehDriver,
            odometerKm: Number(vehOdo) || 0,
            status: vehStatus,
          },
          actor,
          schoolId
        );
      }
      return operationsApi.createVehicle(
        {
          campusId,
          registrationNumber: vehReg,
          vehicleType: vehType,
          capacity: Number(vehCap) || 40,
          routeName: vehRoute,
          driverName: vehDriver,
          odometerKm: Number(vehOdo) || 0,
          status: vehStatus,
        },
        actor,
        schoolId
      );
    },
    onSuccess: () => {
      setVehicleModalOpen(false);
      setEditingVehicle(null);
      void queryClient.invalidateQueries({ queryKey: ['transport', schoolId] });
      void queryClient.invalidateQueries({ queryKey: ['command-center'] });
      void queryClient.invalidateQueries({ queryKey: ['audit-logs'] });
      toast({
        variant: 'success',
        title: editingVehicle ? 'Vehicle Updated' : 'Vehicle Registered',
        description: 'Fleet register updated and logged to audit trail.',
      });
    },
    onError: (err) => {
      toast({
        variant: 'error',
        title: 'Could Not Save Vehicle',
        description: err instanceof Error ? err.message : 'Save failed.',
      });
    },
  });

  const docUpsertMutation = useMutation({
    mutationFn: () => {
      if (!docModalVehicle) throw new Error('No vehicle selected.');
      return operationsApi.upsertVehicleDocument(
        {
          vehicleId: docModalVehicle.id,
          docType,
          referenceNumber: docRefNumber,
          expiryDate: docExpiryDate,
        },
        actor,
        schoolId
      );
    },
    onSuccess: (res) => {
      setDocModalVehicle(null);
      setDocRefNumber('');
      void queryClient.invalidateQueries({ queryKey: ['transport', schoolId] });
      void queryClient.invalidateQueries({ queryKey: ['command-center'] });
      void queryClient.invalidateQueries({ queryKey: ['audit-logs'] });
      toast({
        variant: 'success',
        title: res.action === 'renewed' ? 'Compliance Document Renewed' : 'Compliance Document Added',
        description: '30-day compliance expiry alerts & KPI counts refreshed.',
      });
    },
    onError: (err) => {
      toast({
        variant: 'error',
        title: 'Document Save Failed',
        description: err instanceof Error ? err.message : 'Unable to save compliance document.',
      });
    },
  });

  const scheduleDoneMutation = useMutation({
    mutationFn: (scheduleId: string) =>
      operationsApi.markScheduleCompleted(scheduleId, actor, schoolId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['transport', schoolId] });
      void queryClient.invalidateQueries({ queryKey: ['audit-logs'] });
      toast({
        variant: 'success',
        title: 'Preventive Service Marked Completed',
        description: 'Schedule updated and upcoming due counters refreshed.',
      });
    },
    onError: (err) => {
      toast({
        variant: 'error',
        title: 'Update Failed',
        description: err instanceof Error ? err.message : 'Unable to mark schedule complete.',
      });
    },
  });

  const fuelMutation = useMutation({
    mutationFn: () => {
      if (!detailVehicle) throw new Error('No vehicle selected');
      return operationsApi.addFuelLog(
        {
          vehicleId: detailVehicle.id,
          fillDate: fuelDate,
          litres: Number(fuelLitres) || 0,
          cost: Number(fuelCost) || 0,
          odometerKm: Number(fuelOdo) || detailVehicle.odometerKm,
        },
        actor,
        schoolId
      );
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['transport', schoolId] });
      void queryClient.invalidateQueries({ queryKey: ['audit-logs'] });
      toast({ variant: 'success', title: 'Fuel Log Recorded' });
    },
    onError: (err) => {
      toast({
        variant: 'error',
        title: 'Failed to Record Fuel',
        description: err instanceof Error ? err.message : 'Save failed.',
      });
    },
  });

  const scheduleMutation = useMutation({
    mutationFn: () =>
      operationsApi.addMaintenanceSchedule(
        {
          vehicleId: schedVehicleId || data?.vehicles[0]?.id || '',
          serviceType: schedServiceType,
          dueDate: schedDueDate,
          dueOdometer: schedDueOdo ? Number(schedDueOdo) : null,
          assignedVendor: schedVendor || null,
          estimatedCost: Number(schedEstCost) || 0,
        },
        actor,
        schoolId
      ),
    onSuccess: () => {
      setSchedModalOpen(false);
      setSchedVendor('');
      void queryClient.invalidateQueries({ queryKey: ['transport', schoolId] });
      void queryClient.invalidateQueries({ queryKey: ['audit-logs'] });
      toast({ variant: 'success', title: 'Maintenance Schedule Added' });
    },
    onError: (err) => {
      toast({
        variant: 'error',
        title: 'Could Not Schedule Service',
        description: err instanceof Error ? err.message : 'Save failed.',
      });
    },
  });

  const lifecycleMutation = useMutation({
    mutationFn: (args: {
      req: MaintenanceRequestItem;
      action: 'approve' | 'reject' | 'start' | 'complete';
      comment?: string;
      actualCost?: number;
      completionOdometer?: number;
      completionDate?: string;
    }) =>
      operationsApi.updateMaintenanceLifecycle(
        {
          requestId: args.req.id,
          vehicleId: args.req.vehicleId,
          action: args.action,
          comment: args.comment,
          actualCost: args.actualCost,
          completionOdometer: args.completionOdometer,
          completionDate: args.completionDate,
        },
        actor,
        schoolId
      ),
    onSuccess: (_, vars) => {
      setCompleteTarget(null);
      setRejectTarget(null);
      void queryClient.invalidateQueries({ queryKey: ['transport', schoolId] });
      void queryClient.invalidateQueries({ queryKey: ['command-center'] });
      void queryClient.invalidateQueries({ queryKey: ['audit-logs'] });
      toast({
        variant: 'success',
        title: `Maintenance ${vars.action.toUpperCase()}`,
        description:
          vars.action === 'start'
            ? 'Vehicle marked Under Maintenance and blocked from dispatch.'
            : vars.action === 'complete'
              ? 'Service completed and vehicle returned to Available.'
              : 'Maintenance request status updated and audited.',
      });
    },
    onError: (err) => {
      toast({
        variant: 'error',
        title: 'Lifecycle Update Failed',
        description: err instanceof Error ? err.message : 'Update failed.',
      });
    },
  });

  const kpis = useMemo(() => {
    if (!data) {
      return { total: 0, avail: 0, maint: 0, dueSoon: 0, docsExpiring: 0, openReqs: 0 };
    }
    const total = data.vehicles.length;
    const avail = data.vehicles.filter((v) => v.status === 'available').length;
    const maint = data.vehicles.filter((v) => v.status === 'maintenance').length;
    const nowMs = Date.now();
    const dueSoon = data.maintenanceSchedules.filter((s) => {
      if (s.status === 'completed') return false;
      const d = new Date(s.dueDate).getTime();
      return Number.isFinite(d) && (d - nowMs) / 86400_000 <= 30;
    }).length;
    const docsExpiring = data.vehicles.reduce(
      (sum, v) => sum + v.documents.filter((d) => d.isExpiringSoon || d.isExpired).length,
      0
    );
    const openReqs = data.maintenanceRequests.filter(
      (r) => r.status !== 'completed' && r.status !== 'rejected'
    ).length;
    return { total, avail, maint, dueSoon, docsExpiring, openReqs };
  }, [data]);

  if (isLoading) return <PageSkeleton />;
  if (isError || !data) {
    return (
      <ErrorState
        title="Unable to load Transport & Fleet Compliance"
        message={error instanceof Error ? error.message : undefined}
        onRetry={() => refetch()}
      />
    );
  }

  const openAddVehicle = () => {
    setEditingVehicle(null);
    setVehCampusId(data.campuses[0]?.id ?? 'none');
    setVehReg('');
    setVehType('42-Seater School Bus');
    setVehCap('42');
    setVehRoute('');
    setVehDriver('');
    setVehOdo('0');
    setVehStatus('available');
    setVehicleModalOpen(true);
  };

  const openEditVehicle = (v: VehicleItem) => {
    setEditingVehicle(v);
    setVehCampusId(v.campusId || 'none');
    setVehReg(v.registrationNumber);
    setVehType(v.vehicleType);
    setVehCap(String(v.capacity));
    setVehRoute(v.routeName === 'Unassigned Route' ? '' : v.routeName);
    setVehDriver(v.driverName === 'Unassigned' ? '' : v.driverName);
    setVehOdo(String(v.odometerKm));
    setVehStatus(v.status);
    setVehicleModalOpen(true);
  };

  const openDocModalFor = (
    v: VehicleItem,
    prefillType: 'insurance' | 'fitness' | 'permit' | 'pollution' = 'insurance'
  ) => {
    const existing = v.documents.find((d) => d.documentType.toLowerCase() === prefillType);
    setDocModalVehicle(v);
    setDocType(prefillType);
    setDocRefNumber(existing?.documentNumber ?? '');
    setDocExpiryDate(
      existing?.expiryDate || new Date(Date.now() + 365 * 86400_000).toISOString().slice(0, 10)
    );
  };

  const openDetailFor = (v: VehicleItem) => {
    setDetailVehicle(v);
    setFuelOdo(String(v.odometerKm));
  };

  const openReportFor = (registration?: string, prefillDesc?: string, prefillCost?: number) => {
    setRegNumber(registration || data.vehicles[0]?.registrationNumber || '');
    if (prefillDesc !== undefined) setDescription(prefillDesc);
    if (prefillCost !== undefined) setEstimatedCost(String(prefillCost));
    setIssueModalOpen(true);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-serif text-2xl font-semibold text-[#0B1F3A]">
            Transport &amp; Fleet Compliance
          </h1>
          <p className="mt-0.5 text-xs text-slate-500">
            Fleet register, 30-day statutory document expiry, maintenance approval lifecycle, and fuel logs
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={openAddVehicle}>
            <Plus className="h-4 w-4" /> Add Vehicle
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setSchedVehicleId(data.vehicles[0]?.id ?? '');
              setSchedModalOpen(true);
            }}
            disabled={data.vehicles.length === 0}
          >
            <CalendarClock className="h-4 w-4" /> Schedule Service
          </Button>
          <Button variant="gold" size="sm" onClick={() => openReportFor()}>
            <Wrench className="h-4 w-4" /> Report Vehicle Issue
          </Button>
        </div>
      </div>

      {/* Transport Overview KPI Strip (Module 5 Required) */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <Card>
          <CardContent className="p-3.5">
            <p className="text-[11px] text-slate-500">Total Vehicles</p>
            <p className="font-kpi mt-1 text-xl font-semibold tabular-nums text-[#0B1F3A]">
              {kpis.total}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-3.5">
            <p className="text-[11px] text-slate-500">Available</p>
            <p className="font-kpi mt-1 text-xl font-semibold tabular-nums text-[#0F766E]">
              {kpis.avail}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-3.5">
            <p className="text-[11px] text-slate-500">Under Maintenance</p>
            <p className="font-kpi mt-1 text-xl font-semibold tabular-nums text-amber-700">
              {kpis.maint}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-3.5">
            <p className="text-[11px] text-slate-500">Service Due (≤30d)</p>
            <p className="font-kpi mt-1 text-xl font-semibold tabular-nums text-[#9A7838]">
              {kpis.dueSoon}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-3.5">
            <p className="text-[11px] text-slate-500">Docs Expiring (≤30d)</p>
            <p className="font-kpi mt-1 text-xl font-semibold tabular-nums text-rose-700">
              {kpis.docsExpiring}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-3.5">
            <p className="text-[11px] text-slate-500">Open Maint. Reqs</p>
            <p className="font-kpi mt-1 text-xl font-semibold tabular-nums text-[#0B1F3A]">
              {kpis.openReqs}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Fleet Cards */}
      {data.vehicles.length === 0 ? (
        <EmptyState
          title="No fleet vehicles registered"
          description="Click Add Vehicle to register school buses and track compliance documents."
          icon={Bus}
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {data.vehicles.map((v) => {
            const expiringDocs = v.documents.filter((d) => d.isExpiringSoon || d.isExpired);
            return (
              <Card key={v.id} className="flex flex-col justify-between">
                <CardHeader className="pb-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <CardTitle className="font-mono text-base">
                        {v.registrationNumber}
                      </CardTitle>
                      <CardDescription>
                        {v.vehicleType} · {v.capacity} seats
                      </CardDescription>
                    </div>
                    <Badge
                      variant={
                        v.status === 'available'
                          ? 'teal'
                          : v.status === 'maintenance'
                            ? 'amber'
                            : 'rose'
                      }
                    >
                      {v.status === 'maintenance' ? 'UNDER MAINTENANCE' : v.status.toUpperCase()}
                    </Badge>
                  </div>
                </CardHeader>
                <CardContent className="space-y-3 text-xs">
                  <div className="space-y-1.5 text-slate-600">
                    {v.campusName && (
                      <p className="flex items-center gap-2 font-medium text-[#0B1F3A]">
                        <Building2 className="h-3.5 w-3.5 text-[#9A7838]" />
                        <span>{v.campusName}</span>
                      </p>
                    )}
                    <p className="flex items-center gap-2">
                      <MapPin className="h-3.5 w-3.5 text-[#9A7838]" />
                      <span>{v.routeName}</span>
                    </p>
                    <p className="flex items-center gap-2">
                      <User className="h-3.5 w-3.5 text-slate-400" />
                      <span>{v.driverName}</span>
                    </p>
                    <p className="flex items-center gap-2 tabular-nums">
                      <Gauge className="h-3.5 w-3.5 text-slate-400" />
                      <span>
                        Odometer: {v.odometerKm.toLocaleString('en-IN')} km
                        {v.lastServiceDate ? ` · Last service ${formatDate(v.lastServiceDate)}` : ''}
                      </span>
                    </p>
                  </div>

                  {/* Document Compliance Pills */}
                  <div className="space-y-1.5 border-t border-slate-100 pt-3">
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      Compliance Documents (30d Window)
                    </p>
                    {v.documents.length === 0 ? (
                      <p className="text-[11px] text-slate-400">No documents uploaded.</p>
                    ) : (
                      <div className="flex flex-wrap gap-1.5">
                        {v.documents.map((doc) => (
                          <Badge
                            key={doc.id}
                            variant={
                              doc.isExpired
                                ? 'rose'
                                : doc.isExpiringSoon
                                  ? 'amber'
                                  : 'teal'
                            }
                            title={`Expires ${formatDate(doc.expiryDate)}`}
                          >
                            {doc.isExpired || doc.isExpiringSoon ? (
                              <AlertTriangle className="h-3 w-3" />
                            ) : (
                              <CheckCircle2 className="h-3 w-3" />
                            )}
                            {doc.documentType}:{' '}
                            {doc.isExpired
                              ? 'EXPIRED'
                              : doc.isExpiringSoon
                                ? `${doc.daysToExpiry}d left`
                                : formatDate(doc.expiryDate)}
                          </Badge>
                        ))}
                      </div>
                    )}
                    {expiringDocs.length > 0 && (
                      <p className="flex items-center gap-1 pt-1 text-[11px] font-medium text-amber-700">
                        <ShieldAlert className="h-3.5 w-3.5" /> {expiringDocs.length} document(s) require renewal within 30 days
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    <Button
                      variant="outline"
                      size="sm"
                      className="flex-1"
                      onClick={() => openDetailFor(v)}
                    >
                      <Eye className="h-3.5 w-3.5" /> Details &amp; Fuel
                    </Button>
                    {canManageTransport && (
                      <>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => openDocModalFor(v)}
                          title="Add / Renew Compliance Document"
                        >
                          <FileCheck2 className="h-3.5 w-3.5 text-[#9A7838]" />
                          Doc
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => openEditVehicle(v)}
                          title="Edit vehicle"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => openReportFor(v.registrationNumber)}
                          title="Report issue"
                        >
                          <Wrench className="h-3.5 w-3.5" />
                        </Button>
                      </>
                    )}
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {/* Maintenance Requests Queue & Approval/Lifecycle Controls */}
      <Card>
        <CardHeader>
          <CardTitle>Maintenance Requests &amp; Approval Queue</CardTitle>
          <CardDescription>
            Approve/reject requests, start maintenance (locks vehicle from dispatch), and complete with actual cost &amp; odometer
          </CardDescription>
        </CardHeader>
        <CardContent>
          {data.maintenanceRequests.length === 0 ? (
            <EmptyState
              title="No maintenance requests"
              description="All fleet vehicles are operating normally."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-100 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    <th className="py-2.5 pr-4">Vehicle</th>
                    <th className="py-2.5 pr-4">Category &amp; Issue</th>
                    <th className="py-2.5 pr-4">Priority</th>
                    <th className="py-2.5 pr-4">Downtime</th>
                    <th className="py-2.5 pr-4 text-right">Est. / Actual Cost</th>
                    <th className="py-2.5 pr-4">Status</th>
                    <th className="py-2.5 pr-4">Reported</th>
                    <th className="py-2.5 text-right">Lifecycle Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.maintenanceRequests.map((m) => {
                    const st = m.status.toLowerCase();
                    const requiresPrincipal =
                      m.priority === 'high' || m.priority === 'critical' || m.estimatedCost >= 10_000;
                    const canApproveRow = requiresPrincipal
                      ? canApproveHighPriority
                      : canApproveMaintenance;
                    return (
                      <tr key={m.id} className="hover:bg-[#F5F7FA]/60">
                        <td className="py-3 pr-4 font-mono font-semibold text-[#0B1F3A]">
                          {m.registrationNumber}
                        </td>
                        <td className="py-3 pr-4">
                          <p className="font-medium text-[#0B1F3A]">{m.issueCategory}</p>
                          <p className="text-[11px] text-slate-500">{m.description}</p>
                        </td>
                        <td className="py-3 pr-4">
                          <Badge
                            variant={
                              m.priority === 'critical' || m.priority === 'high'
                                ? 'rose'
                                : m.priority === 'medium' || m.priority === 'normal'
                                  ? 'amber'
                                  : 'default'
                            }
                          >
                            {m.priority.toUpperCase()}
                          </Badge>
                          {requiresPrincipal && (st === 'submitted' || st === 'open') && (
                            <p className="mt-0.5 text-[10px] font-medium text-rose-700">
                              Principal Req.
                            </p>
                          )}
                        </td>
                        <td className="py-3 pr-4 tabular-nums text-slate-600">
                          {m.estimatedDowntimeHours != null ? `${m.estimatedDowntimeHours}h` : '—'}
                        </td>
                        <td className="py-3 pr-4 text-right tabular-nums">
                          <p className="font-semibold text-[#0B1F3A]">
                            {formatINR(m.estimatedCost)}
                          </p>
                          {m.actualCost != null && (
                            <p className="text-[10px] text-teal-700">
                              Actual: {formatINR(m.actualCost)}
                            </p>
                          )}
                        </td>
                        <td className="py-3 pr-4">
                          <Badge
                            variant={
                              st === 'completed'
                                ? 'teal'
                                : st === 'rejected'
                                  ? 'rose'
                                  : 'amber'
                            }
                          >
                            {m.status}
                          </Badge>
                        </td>
                        <td className="py-3 pr-4 tabular-nums text-slate-500">
                          {formatDateTime(m.createdAt)}
                        </td>
                        <td className="py-3 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            {(st === 'submitted' || st === 'open') && (
                              canApproveRow ? (
                                <>
                                  <Button
                                    size="sm"
                                    variant="default"
                                    disabled={lifecycleMutation.isPending}
                                    title="Approve maintenance request"
                                    onClick={() =>
                                      lifecycleMutation.mutate({ req: m, action: 'approve' })
                                    }
                                  >
                                    <Check className="h-3.5 w-3.5" /> Approve
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="border-rose-200 text-rose-700 hover:bg-rose-50"
                                    disabled={lifecycleMutation.isPending}
                                    onClick={() => setRejectTarget(m)}
                                  >
                                    <X className="h-3.5 w-3.5" />
                                  </Button>
                                </>
                              ) : (
                                <Badge variant="default" className="text-[10px]">
                                  {requiresPrincipal
                                    ? 'Awaiting Principal Approval'
                                    : 'Awaiting Principal / Finance'}
                                </Badge>
                              )
                            )}
                            {st === 'approved' && (
                              canManageTransport ? (
                                <Button
                                  size="sm"
                                  variant="gold"
                                  disabled={lifecycleMutation.isPending}
                                  onClick={() =>
                                    lifecycleMutation.mutate({ req: m, action: 'start' })
                                  }
                                >
                                  <Play className="h-3.5 w-3.5" /> Start Work
                                </Button>
                              ) : (
                                <span className="text-[11px] text-slate-400">
                                  Approved · Pending Start
                                </span>
                              )
                            )}
                            {st === 'in_progress' && (
                              canManageTransport ? (
                                <Button
                                  size="sm"
                                  variant="teal"
                                  disabled={lifecycleMutation.isPending}
                                  onClick={() => {
                                    const veh = data.vehicles.find((v) => v.id === m.vehicleId);
                                    setActualCostStr(String(m.estimatedCost));
                                    setCompletionOdoStr(String(veh?.odometerKm ?? 0));
                                    setCompletionDateStr(new Date().toISOString().slice(0, 10));
                                    setCompleteTarget(m);
                                  }}
                                >
                                  <CheckCircle2 className="h-3.5 w-3.5" /> Complete
                                </Button>
                              ) : (
                                <span className="text-[11px] text-slate-400">In Progress</span>
                              )
                            )}
                            {(st === 'completed' || st === 'rejected') && (
                              <span className="text-[11px] text-slate-400">Closed</span>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Maintenance Schedules & Recent Fuel Logs */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Scheduled Preventive Maintenance</CardTitle>
            <CardDescription>Upcoming service milestones from `maintenance_schedules`</CardDescription>
          </CardHeader>
          <CardContent>
            {data.maintenanceSchedules.length === 0 ? (
              <EmptyState
                title="No preventive maintenance schedules"
                description="Click Schedule Service to add upcoming vehicle service dates."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-100 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      <th className="py-2 pr-3">Vehicle</th>
                      <th className="py-2 pr-3">Service</th>
                      <th className="py-2 pr-3">Assigned Vendor</th>
                      <th className="py-2 pr-3">Due Date / Odo</th>
                      <th className="py-2 pr-3 text-right">Est. Cost</th>
                      <th className="py-2 pr-3">Status</th>
                      <th className="py-2 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.maintenanceSchedules.map((s) => (
                      <tr key={s.id} className="hover:bg-[#F5F7FA]/60">
                        <td className="py-2.5 pr-3 font-mono font-semibold text-[#0B1F3A]">
                          {s.registrationNumber}
                        </td>
                        <td className="py-2.5 pr-3 text-[#0B1F3A]">{s.serviceType}</td>
                        <td className="py-2.5 pr-3 text-slate-600">
                          {s.assignedVendor || '—'}
                        </td>
                        <td className="py-2.5 pr-3 tabular-nums text-slate-600">
                          <p>{formatDate(s.dueDate)}</p>
                          <p className="text-[10px] text-slate-400">
                            {s.dueOdometer != null
                              ? `${s.dueOdometer.toLocaleString('en-IN')} km`
                              : 'Time-based'}
                          </p>
                        </td>
                        <td className="py-2.5 pr-3 text-right font-semibold tabular-nums text-[#0B1F3A]">
                          {formatINR(s.estimatedCost)}
                        </td>
                        <td className="py-2.5 pr-3">
                          <Badge variant={s.status === 'completed' ? 'teal' : 'amber'}>
                            {s.status}
                          </Badge>
                        </td>
                        <td className="py-2.5 text-right">
                          {s.status !== 'completed' ? (
                            <div className="inline-flex items-center gap-1">
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() =>
                                  openReportFor(
                                    s.registrationNumber,
                                    `Preventive Service: ${s.serviceType}`,
                                    s.estimatedCost
                                  )
                                }
                              >
                                Raise Req
                              </Button>
                              <Button
                                size="sm"
                                variant="default"
                                disabled={scheduleDoneMutation.isPending}
                                onClick={() => scheduleDoneMutation.mutate(s.id)}
                              >
                                Mark Done
                              </Button>
                            </div>
                          ) : (
                            <span className="text-[11px] text-slate-400">Done</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Fuel className="h-4 w-4 text-[#9A7838]" /> Fleet Fuel Logs
            </CardTitle>
            <CardDescription>Recent fills recorded in `fuel_logs`</CardDescription>
          </CardHeader>
          <CardContent>
            {data.fuelLogs.length === 0 ? (
              <EmptyState
                title="No fuel logs recorded"
                description="Open any vehicle's Details & Fuel modal to record a diesel/petrol fill."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-100 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      <th className="py-2 pr-3">Vehicle</th>
                      <th className="py-2 pr-3">Date</th>
                      <th className="py-2 pr-3 text-right">Litres</th>
                      <th className="py-2 pr-3 text-right">Cost</th>
                      <th className="py-2 text-right">Odometer</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.fuelLogs.slice(0, 10).map((f) => (
                      <tr key={f.id} className="hover:bg-[#F5F7FA]/60">
                        <td className="py-2.5 pr-3 font-mono font-semibold text-[#0B1F3A]">
                          {f.registrationNumber}
                        </td>
                        <td className="py-2.5 pr-3 tabular-nums text-slate-600">
                          {formatDate(f.fillDate)}
                        </td>
                        <td className="py-2.5 pr-3 text-right tabular-nums text-[#0B1F3A]">
                          {f.litres} L
                        </td>
                        <td className="py-2.5 pr-3 text-right font-semibold tabular-nums text-[#0B1F3A]">
                          {formatINR(f.cost)}
                        </td>
                        <td className="py-2.5 text-right tabular-nums text-slate-500">
                          {f.odometerKm.toLocaleString('en-IN')} km
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Add / Edit Vehicle Modal */}
      <Dialog open={vehicleModalOpen} onOpenChange={setVehicleModalOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{editingVehicle ? 'Edit Vehicle' : 'Register New Vehicle'}</DialogTitle>
            <DialogDescription>
              Updates `public.vehicles` and records an immutable `audit_logs` entry.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 text-xs">
            <div>
              <label className="mb-1 block font-medium text-[#0B1F3A]">Campus</label>
              <Select value={vehCampusId} onValueChange={setVehCampusId}>
                <SelectTrigger className="text-xs">
                  <SelectValue placeholder="Select campus..." />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Unassigned Campus</SelectItem>
                  {data.campuses.map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.name} ({c.code})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {!editingVehicle && (
              <div>
                <label className="mb-1 block font-medium text-[#0B1F3A]">
                  Registration Number
                </label>
                <Input
                  value={vehReg}
                  onChange={(e) => setVehReg(e.target.value)}
                  placeholder="KA-01-HG-7788"
                  className="text-xs"
                />
              </div>
            )}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block font-medium text-[#0B1F3A]">Vehicle Type</label>
                <Input
                  value={vehType}
                  onChange={(e) => setVehType(e.target.value)}
                  className="text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-[#0B1F3A]">Capacity</label>
                <Input
                  type="number"
                  value={vehCap}
                  onChange={(e) => setVehCap(e.target.value)}
                  className="text-xs"
                />
              </div>
            </div>
            <div>
              <label className="mb-1 block font-medium text-[#0B1F3A]">Assigned Route</label>
              <Input
                value={vehRoute}
                onChange={(e) => setVehRoute(e.target.value)}
                placeholder="Route 09 · HSR – Bellandur"
                className="text-xs"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block font-medium text-[#0B1F3A]">Driver Name</label>
                <Input
                  value={vehDriver}
                  onChange={(e) => setVehDriver(e.target.value)}
                  className="text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-[#0B1F3A]">Odometer (km)</label>
                <Input
                  type="number"
                  value={vehOdo}
                  onChange={(e) => setVehOdo(e.target.value)}
                  className="text-xs"
                />
              </div>
            </div>
            <div>
              <label className="mb-1 block font-medium text-[#0B1F3A]">Status</label>
              <Select
                value={vehStatus}
                onValueChange={(v) =>
                  setVehStatus(v as 'available' | 'maintenance' | 'inactive')
                }
              >
                <SelectTrigger className="text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="available">Available</SelectItem>
                  <SelectItem value="maintenance">Under Maintenance</SelectItem>
                  <SelectItem value="inactive">Inactive</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" size="sm" onClick={() => setVehicleModalOpen(false)}>
                Cancel
              </Button>
              <Button
                variant="default"
                size="sm"
                disabled={
                  saveVehicleMutation.isPending || (!editingVehicle && !vehReg.trim())
                }
                onClick={() => saveVehicleMutation.mutate()}
              >
                {saveVehicleMutation.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {editingVehicle ? 'Save Changes' : 'Register Vehicle'}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Vehicle Detail & Fuel Log Modal */}
      <Dialog open={Boolean(activeDetailVehicle)} onOpenChange={(o) => !o && setDetailVehicle(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="font-mono">
              {activeDetailVehicle?.registrationNumber} · Vehicle History &amp; Fuel
            </DialogTitle>
            <DialogDescription>
              {activeDetailVehicle?.vehicleType} · {activeDetailVehicle?.routeName} · Driver:{' '}
              {activeDetailVehicle?.driverName}
            </DialogDescription>
          </DialogHeader>
          {activeDetailVehicle && (
            <div className="space-y-4 text-xs">
              {/* Compliance Documents + Add/Renew trigger */}
              <div className="rounded-xl border border-slate-200 bg-white p-3">
                <div className="mb-2 flex items-center justify-between">
                  <p className="font-semibold text-[#0B1F3A]">Statutory &amp; Compliance Documents</p>
                  {canManageTransport && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => openDocModalFor(activeDetailVehicle)}
                    >
                      <FileCheck2 className="h-3.5 w-3.5 text-[#9A7838]" />
                      Add / Renew Document
                    </Button>
                  )}
                </div>
                {activeDetailVehicle.documents.length === 0 ? (
                  <p className="text-[11px] text-slate-500">No documents recorded for this vehicle.</p>
                ) : (
                  <div className="space-y-1.5">
                    {activeDetailVehicle.documents.map((d) => (
                      <div
                        key={d.id}
                        className="flex items-center justify-between rounded-lg bg-[#F5F7FA] px-2.5 py-1.5"
                      >
                        <div>
                          <span className="font-semibold uppercase text-[#0B1F3A]">
                            {d.documentType}
                          </span>
                          <span className="ml-2 font-mono text-[11px] text-slate-500">
                            {d.documentNumber || '—'}
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <Badge
                            variant={
                              d.isExpired ? 'rose' : d.isExpiringSoon ? 'amber' : 'teal'
                            }
                          >
                            {d.isExpired ? 'EXPIRED' : `Exp ${formatDate(d.expiryDate)}`}
                          </Badge>
                          {canManageTransport && (
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-6 px-2 text-[11px]"
                              onClick={() =>
                                openDocModalFor(
                                  activeDetailVehicle,
                                  (['insurance', 'fitness', 'permit', 'pollution'].includes(
                                    d.documentType.toLowerCase()
                                  )
                                    ? d.documentType.toLowerCase()
                                    : 'insurance') as
                                    | 'insurance'
                                    | 'fitness'
                                    | 'permit'
                                    | 'pollution'
                                )
                              }
                            >
                              Renew
                            </Button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="rounded-xl border border-slate-200 bg-[#F5F7FA] p-3">
                <p className="mb-2 font-semibold text-[#0B1F3A]">Record Fuel Fill</p>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <Input
                    type="date"
                    value={fuelDate}
                    onChange={(e) => setFuelDate(e.target.value)}
                    className="text-xs"
                  />
                  <Input
                    type="number"
                    placeholder="Litres"
                    value={fuelLitres}
                    onChange={(e) => setFuelLitres(e.target.value)}
                    className="text-xs"
                  />
                  <Input
                    type="number"
                    placeholder="Cost ₹"
                    value={fuelCost}
                    onChange={(e) => setFuelCost(e.target.value)}
                    className="text-xs"
                  />
                  <Input
                    type="number"
                    placeholder="Odometer"
                    value={fuelOdo}
                    onChange={(e) => setFuelOdo(e.target.value)}
                    className="text-xs"
                  />
                </div>
                <Button
                  size="sm"
                  variant="default"
                  className="mt-2"
                  disabled={fuelMutation.isPending}
                  onClick={() => fuelMutation.mutate()}
                >
                  {fuelMutation.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Save Fuel Log
                </Button>
              </div>

              <div>
                <p className="mb-1.5 font-semibold text-[#0B1F3A]">
                  Recent Maintenance &amp; Fuel History
                </p>
                <div className="max-h-48 space-y-1.5 overflow-y-auto">
                  {data.maintenanceRequests
                    .filter((m) => m.vehicleId === activeDetailVehicle.id)
                    .map((m) => (
                      <div
                        key={m.id}
                        className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2"
                      >
                        <div>
                          <p className="font-medium text-[#0B1F3A]">{m.issueCategory}</p>
                          <p className="text-[11px] text-slate-500">{m.description}</p>
                        </div>
                        <Badge variant={m.status === 'completed' ? 'teal' : 'amber'}>
                          {m.status}
                        </Badge>
                      </div>
                    ))}
                  {data.fuelLogs
                    .filter((f) => f.vehicleId === activeDetailVehicle.id)
                    .map((f) => (
                      <div
                        key={f.id}
                        className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2"
                      >
                        <span>
                          Fuel: {f.litres} L on {formatDate(f.fillDate)} ({f.odometerKm} km)
                        </span>
                        <strong className="tabular-nums">{formatINR(f.cost)}</strong>
                      </div>
                    ))}
                </div>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Schedule Preventive Maintenance Modal */}
      <Dialog open={schedModalOpen} onOpenChange={setSchedModalOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Schedule Preventive Maintenance</DialogTitle>
            <DialogDescription>
              Adds a scheduled milestone to `maintenance_schedules`.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 text-xs">
            <div>
              <label className="mb-1 block font-medium text-[#0B1F3A]">Vehicle</label>
              <Select value={schedVehicleId} onValueChange={setSchedVehicleId}>
                <SelectTrigger className="text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {data.vehicles.map((v) => (
                    <SelectItem key={v.id} value={v.id}>
                      {v.registrationNumber} ({v.routeName})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <label className="mb-1 block font-medium text-[#0B1F3A]">Service Type</label>
              <Input
                value={schedServiceType}
                onChange={(e) => setSchedServiceType(e.target.value)}
                className="text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium text-[#0B1F3A]">
                Assigned Vendor (Optional)
              </label>
              <Input
                value={schedVendor}
                onChange={(e) => setSchedVendor(e.target.value)}
                placeholder="e.g. Sri Sai Fleet Workshop"
                className="text-xs"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block font-medium text-[#0B1F3A]">Due Date</label>
                <Input
                  type="date"
                  value={schedDueDate}
                  onChange={(e) => setSchedDueDate(e.target.value)}
                  className="text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-[#0B1F3A]">Est. Cost (₹)</label>
                <Input
                  type="number"
                  value={schedEstCost}
                  onChange={(e) => setSchedEstCost(e.target.value)}
                  className="text-xs"
                />
              </div>
            </div>
            <div>
              <label className="mb-1 block font-medium text-[#0B1F3A]">
                Due Odometer (optional)
              </label>
              <Input
                type="number"
                value={schedDueOdo}
                onChange={(e) => setSchedDueOdo(e.target.value)}
                placeholder="e.g. 75000"
                className="text-xs"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" size="sm" onClick={() => setSchedModalOpen(false)}>
                Cancel
              </Button>
              <Button
                variant="default"
                size="sm"
                disabled={scheduleMutation.isPending}
                onClick={() => scheduleMutation.mutate()}
              >
                {scheduleMutation.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Save Schedule
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Complete Maintenance Confirmation Modal */}
      <Dialog open={Boolean(completeTarget)} onOpenChange={(o) => !o && setCompleteTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Complete Maintenance &amp; Release Vehicle</DialogTitle>
            <DialogDescription>
              Captures actual cost &amp; odometer, updates `last_service_date`, and marks vehicle Available.
            </DialogDescription>
          </DialogHeader>
          {completeTarget && (
            <div className="space-y-3 text-xs">
              <div>
                <label className="mb-1 block font-medium text-[#0B1F3A]">Actual Cost (₹)</label>
                <Input
                  type="number"
                  step="0.01"
                  value={actualCostStr}
                  onChange={(e) => setActualCostStr(e.target.value)}
                  className="text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-[#0B1F3A]">
                  Completion Odometer (km)
                </label>
                <Input
                  type="number"
                  value={completionOdoStr}
                  onChange={(e) => setCompletionOdoStr(e.target.value)}
                  className="text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-[#0B1F3A]">Completion Date</label>
                <Input
                  type="date"
                  value={completionDateStr}
                  onChange={(e) => setCompletionDateStr(e.target.value)}
                  className="text-xs"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <Button variant="outline" size="sm" onClick={() => setCompleteTarget(null)}>
                  Cancel
                </Button>
                <Button
                  variant="teal"
                  size="sm"
                  disabled={lifecycleMutation.isPending}
                  onClick={() =>
                    lifecycleMutation.mutate({
                      req: completeTarget,
                      action: 'complete',
                      actualCost: Number(actualCostStr) || 0,
                      completionOdometer: Number(completionOdoStr) || 0,
                      completionDate: completionDateStr,
                    })
                  }
                >
                  {lifecycleMutation.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Confirm Complete &amp; Release
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Reject Maintenance Modal */}
      <Dialog open={Boolean(rejectTarget)} onOpenChange={(o) => !o && setRejectTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Reject Maintenance Request</DialogTitle>
            <DialogDescription>
              Records rejection comment in the audit trail.
            </DialogDescription>
          </DialogHeader>
          {rejectTarget && (
            <div className="space-y-3 text-xs">
              <Input
                value={rejectComment}
                onChange={(e) => setRejectComment(e.target.value)}
                placeholder="Reason for rejecting..."
              />
              <div className="flex justify-end gap-2">
                <Button variant="outline" size="sm" onClick={() => setRejectTarget(null)}>
                  Cancel
                </Button>
                <Button
                  variant="destructive"
                  size="sm"
                  disabled={lifecycleMutation.isPending}
                  onClick={() =>
                    lifecycleMutation.mutate({
                      req: rejectTarget,
                      action: 'reject',
                      comment: rejectComment,
                    })
                  }
                >
                  Confirm Reject
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Report Vehicle Issue Modal (WF05 MAINTENANCE_SUBMITTED) */}
      <Dialog open={issueModalOpen} onOpenChange={setIssueModalOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Report Vehicle Issue (WF05)</DialogTitle>
            <DialogDescription>
              Dispatches `WF05` (`MAINTENANCE_SUBMITTED`) and creates a tracked maintenance request.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 text-xs">
            <div>
              <label className="mb-1 block font-medium text-[#0B1F3A]">Vehicle Registration</label>
              <Select value={regNumber} onValueChange={setRegNumber}>
                <SelectTrigger className="text-xs">
                  <SelectValue placeholder="Select vehicle" />
                </SelectTrigger>
                <SelectContent>
                  {data.vehicles.map((v) => (
                    <SelectItem key={v.id} value={v.registrationNumber}>
                      {v.registrationNumber} ({v.routeName})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <label className="mb-1 block font-medium text-[#0B1F3A]">Issue Category</label>
              <Input
                value={issueCategory}
                onChange={(e) => setIssueCategory(e.target.value)}
                className="text-xs"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block font-medium text-[#0B1F3A]">Priority</label>
                <Select
                  value={priority}
                  onValueChange={(v) =>
                    setPriority(v as 'low' | 'normal' | 'medium' | 'high' | 'critical')
                  }
                >
                  <SelectTrigger className="text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="low">Low</SelectItem>
                    <SelectItem value="normal">Normal</SelectItem>
                    <SelectItem value="medium">Medium</SelectItem>
                    <SelectItem value="high">High (Principal Approval)</SelectItem>
                    <SelectItem value="critical">Critical (Principal Approval)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <label className="mb-1 block font-medium text-[#0B1F3A]">
                  Est. Downtime (Hours)
                </label>
                <Input
                  type="number"
                  step="0.5"
                  min="0.5"
                  value={estimatedDowntime}
                  onChange={(e) => setEstimatedDowntime(e.target.value)}
                  className="text-xs"
                />
              </div>
            </div>
            <div>
              <label className="mb-1 block font-medium text-[#0B1F3A]">
                Estimated Cost (₹)
              </label>
              <Input
                type="number"
                step="0.01"
                value={estimatedCost}
                onChange={(e) => setEstimatedCost(e.target.value)}
                className="text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium text-[#0B1F3A]">Description</label>
              <textarea
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Describe mechanical, tyre, AC, or electrical fault..."
                className="w-full rounded-xl border border-slate-200 bg-[#F5F7FA] p-2.5 text-xs text-[#0B1F3A] focus:border-[#C9A96E] focus:bg-white focus:outline-none"
              />
            </div>
            {duplicateOpenIssue && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-900">
                <strong>Duplicate Unresolved Issue Blocked:</strong>{' '}
                {selectedIssueVehicle?.registrationNumber} already has an active{' '}
                <span className="font-mono">{duplicateOpenIssue.issueCategory}</span> request (
                {duplicateOpenIssue.status}). Resolve or close the existing ticket first.
              </div>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" size="sm" onClick={() => setIssueModalOpen(false)}>
                Cancel
              </Button>
              <Button
                variant="default"
                size="sm"
                disabled={
                  reportMutation.isPending ||
                  wf05Tracker.isTracking ||
                  !description.trim() ||
                  Boolean(duplicateOpenIssue)
                }
                onClick={() => reportMutation.mutate()}
              >
                {(reportMutation.isPending || wf05Tracker.isTracking) && (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                )}
                Submit Maintenance Request
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Add / Renew Compliance Document Modal */}
      <Dialog
        open={Boolean(docModalVehicle)}
        onOpenChange={(o) => !o && setDocModalVehicle(null)}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>
              Add / Renew Document — {docModalVehicle?.registrationNumber}
            </DialogTitle>
            <DialogDescription>
              Persists to `vehicle_documents` &amp; `audit_logs` and recalculates 30-day compliance badges immediately.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 text-xs">
            <div>
              <label className="mb-1 block font-medium text-[#0B1F3A]">Document Type</label>
              <Select
                value={docType}
                onValueChange={(v) =>
                  setDocType(v as 'insurance' | 'fitness' | 'permit' | 'pollution')
                }
              >
                <SelectTrigger className="text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="insurance">Insurance Policy</SelectItem>
                  <SelectItem value="fitness">Fitness Certificate</SelectItem>
                  <SelectItem value="permit">State Transport Permit</SelectItem>
                  <SelectItem value="pollution">Pollution (PUC)</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <label className="mb-1 block font-medium text-[#0B1F3A]">Reference Number</label>
              <Input
                value={docRefNumber}
                onChange={(e) => setDocRefNumber(e.target.value)}
                placeholder="e.g. INS-KA01-2026-991"
                className="text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium text-[#0B1F3A]">Expiry Date</label>
              <Input
                type="date"
                value={docExpiryDate}
                onChange={(e) => setDocExpiryDate(e.target.value)}
                className="text-xs"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" size="sm" onClick={() => setDocModalVehicle(null)}>
                Cancel
              </Button>
              <Button
                variant="default"
                size="sm"
                disabled={docUpsertMutation.isPending || !docRefNumber.trim() || !docExpiryDate}
                onClick={() => docUpsertMutation.mutate()}
              >
                {docUpsertMutation.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Save Compliance Document
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
