import React, { useEffect, useRef } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AppStoreProvider, useAppStore } from '@/store/appStore';
import { ToastProvider, useToast } from '@/components/ui/toast';
import { AppLayout } from '@/components/layout/AppLayout';
import { getDefaultRouteForRole, hasPermission } from '@/lib/rbac';
import { LoginPage } from '@/pages/LoginPage';
import { DashboardPage } from '@/pages/DashboardPage';
import { FeeOverviewPage } from '@/pages/FeeOverviewPage';
import { StudentsPage } from '@/pages/StudentsPage';
import { StudentProfilePage } from '@/pages/StudentProfilePage';
import { BankImportPage } from '@/pages/BankImportPage';
import { ReconciliationPage } from '@/pages/ReconciliationPage';
import { IntelligencePage } from '@/pages/IntelligencePage';
import { RemindersPage } from '@/pages/RemindersPage';
import { WorkflowsPage } from '@/pages/WorkflowsPage';
import { ReportsPage } from '@/pages/ReportsPage';
import { AuditTrailPage } from '@/pages/AuditTrailPage';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
      staleTime: 15_000,
    },
  },
});

function ProtectedShell() {
  const { isAuthenticated, authLoading } = useAppStore();
  if (authLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F5F7FA] text-xs text-slate-500">
        Restoring workspace session...
      </div>
    );
  }
  if (!isAuthenticated) {
    return <Navigate to="/login" replace />;
  }
  return <AppLayout />;
}

function ProtectedRoute({
  allowed,
  deniedMessage,
  children,
}: {
  allowed: boolean;
  deniedMessage: string;
  children: React.ReactNode;
}) {
  const { toast } = useToast();
  const { role } = useAppStore();
  const notifiedRef = useRef(false);

  useEffect(() => {
    if (!allowed && !notifiedRef.current) {
      notifiedRef.current = true;
      toast({
        variant: 'error',
        title: 'Access Denied',
        description: deniedMessage,
      });
    }
  }, [allowed, deniedMessage, toast]);

  if (!allowed) {
    return <Navigate to={getDefaultRouteForRole(role)} replace />;
  }
  return <>{children}</>;
}

function AppRoutes() {
  const { role } = useAppStore();
  const defaultRoute = getDefaultRouteForRole(role);

  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route element={<ProtectedShell />}>
        <Route path="/" element={<Navigate to={defaultRoute} replace />} />
        <Route
          path="/dashboard"
          element={
            <ProtectedRoute
              allowed={hasPermission(role, 'reports.operational.read')}
              deniedMessage="Access Denied: Executive & Operations Dashboard is restricted for System Admin"
            >
              <DashboardPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/fee-overview"
          element={
            <ProtectedRoute
              allowed={hasPermission(role, 'fees.read')}
              deniedMessage="Access Denied: Fee ledger views are restricted from System Admin"
            >
              <FeeOverviewPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/students"
          element={
            <ProtectedRoute
              allowed={hasPermission(role, 'students.read')}
              deniedMessage="Access Denied: Student & parent records are restricted from System Admin"
            >
              <StudentsPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/students/:id"
          element={
            <ProtectedRoute
              allowed={hasPermission(role, 'students.read')}
              deniedMessage="Access Denied: Student & parent records are restricted from System Admin"
            >
              <StudentProfilePage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/bank-import"
          element={
            <ProtectedRoute
              allowed={hasPermission(role, 'bank_statement.import')}
              deniedMessage="Access Denied: Bank Statement Import is restricted to Finance Manager"
            >
              <BankImportPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/import"
          element={
            <ProtectedRoute
              allowed={hasPermission(role, 'bank_statement.import')}
              deniedMessage="Access Denied: Bank Statement Import is restricted to Finance Manager"
            >
              <BankImportPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/reconciliation"
          element={
            <ProtectedRoute
              allowed={hasPermission(role, 'payments.reconcile')}
              deniedMessage="Access Denied: Reconciliation Centre is restricted to Finance Manager & Principal oversight"
            >
              <ReconciliationPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/intelligence"
          element={
            <ProtectedRoute
              allowed={hasPermission(role, 'fees.read')}
              deniedMessage="Access Denied: Collection Intelligence is restricted from System Admin"
            >
              <IntelligencePage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/reminders"
          element={
            <ProtectedRoute
              allowed={hasPermission(role, 'reminders.preview')}
              deniedMessage="Access Denied: Fee Reminder Centre is restricted from System Admin"
            >
              <RemindersPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/workflows"
          element={
            <ProtectedRoute
              allowed={hasPermission(role, 'workflows.monitor')}
              deniedMessage="Access Denied: Technical Workflow Monitor is restricted from School Admin"
            >
              <WorkflowsPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/reports"
          element={
            <ProtectedRoute
              allowed={hasPermission(role, 'reports.operational.read')}
              deniedMessage="Access Denied: Business Reports are restricted from System Admin"
            >
              <ReportsPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/audit-trail"
          element={
            <ProtectedRoute
              allowed={hasPermission(role, 'audit.read')}
              deniedMessage="Access Denied: Audit Trail is restricted to Principal, Finance Manager (financial), and System Admin (technical)"
            >
              <AuditTrailPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/audit"
          element={
            <ProtectedRoute
              allowed={hasPermission(role, 'audit.read')}
              deniedMessage="Access Denied: Audit Trail is restricted to Principal, Finance Manager (financial), and System Admin (technical)"
            >
              <AuditTrailPage />
            </ProtectedRoute>
          }
        />
      </Route>
      <Route path="*" element={<Navigate to={defaultRoute} replace />} />
    </Routes>
  );
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AppStoreProvider>
        <ToastProvider>
          <BrowserRouter>
            <AppRoutes />
          </BrowserRouter>
        </ToastProvider>
      </AppStoreProvider>
    </QueryClientProvider>
  );
}
