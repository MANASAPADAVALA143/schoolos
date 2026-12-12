export type UserRole =
  | 'PRINCIPAL'
  | 'FINANCE_MANAGER'
  | 'SCHOOL_ADMIN'
  | 'TRANSPORT_MANAGER'
  | 'SYSTEM_ADMIN';

/**
 * Granular Indian School ERP permissions (Section 3 specification).
 */
export type Permission =
  | 'students.read'
  | 'students.create'
  | 'students.update'
  | 'admissions.manage'
  | 'parents.read'
  | 'parents.create'
  | 'parents.update'
  | 'consent.manage'
  | 'fees.read'
  | 'fees.import'
  | 'bank_statement.import'
  | 'payments.reconcile'
  | 'payments.post'
  | 'payments.adjust'
  | 'payments.refund'
  | 'reminders.prepare'
  | 'reminders.preview'
  | 'reminders.approve'
  | 'reminders.dispatch'
  | 'reports.financial.read'
  | 'reports.operational.read'
  | 'audit.read'
  | 'audit.financial.read'
  | 'workflows.monitor'
  | 'workflows.retry'
  | 'system.configure'
  | 'credentials.manage';

/**
 * Backwards-compatible aliases kept only so existing UI callers transition smoothly.
 */
export type LegacyCapability =
  | 'view_bank_import'
  | 'run_wf01_import'
  | 'run_wf02_reconcile'
  | 'view_reconciliation'
  | 'post_wf05_payment'
  | 'can_post_payment_amount'
  | 'run_wf03_analysis'
  | 'request_wf04_preview'
  | 'approve_dispatch_wf04'
  | 'generate_wf06_report'
  | 'run_wf07_exceptions'
  | 'retry_workflow_run'
  | 'view_audit_trail';

export type TransportCapability =
  | 'transport.manage'
  | 'maintenance.approve'
  | 'maintenance.approve_high';

export type Capability = Permission | LegacyCapability | TransportCapability;

export interface PermissionContext {
  amount?: number;
  workflowName?: string;
  isEscalation?: boolean;
  isDualApproval?: boolean;
  dualApprovalGranted?: boolean;
  isSystemRetry?: boolean;
}

export const HIGH_VALUE_OVERRIDE_THRESHOLD = 25_000;

export const FINANCE_RETRYABLE_WORKFLOWS = [
  'WF01_FEE_IMPORT',
  'WF02_PAYMENT_RECONCILIATION',
  'WF05_PAYMENT_UPDATE',
] as const;

export const ALL_PERMISSIONS: readonly Permission[] = [
  'students.read',
  'students.create',
  'students.update',
  'admissions.manage',
  'parents.read',
  'parents.create',
  'parents.update',
  'consent.manage',
  'fees.read',
  'fees.import',
  'bank_statement.import',
  'payments.reconcile',
  'payments.post',
  'payments.adjust',
  'payments.refund',
  'reminders.prepare',
  'reminders.preview',
  'reminders.approve',
  'reminders.dispatch',
  'reports.financial.read',
  'reports.operational.read',
  'audit.read',
  'audit.financial.read',
  'workflows.monitor',
  'workflows.retry',
  'system.configure',
  'credentials.manage',
];

export const ROLE_PERMISSIONS: Record<UserRole, ReadonlySet<Permission>> = {
  PRINCIPAL: new Set<Permission>([
    'students.read',
    'parents.read',
    'fees.read',
    'payments.reconcile', // Summary view + high-value >= 25,000 escalations
    'payments.post', // High-value >= 25,000 / dual-approval exceptions only
    'payments.adjust',
    'payments.refund',
    'reminders.preview', // Review escalated campaign summaries
    'reminders.approve', // Exceptional / escalated campaigns only
    'reminders.dispatch', // Exceptional / escalated campaigns only
    'reports.financial.read',
    'reports.operational.read',
    'audit.read',
    'audit.financial.read',
    'workflows.monitor',
  ]),
  FINANCE_MANAGER: new Set<Permission>([
    'students.read',
    'parents.read',
    'fees.read',
    'fees.import',
    'bank_statement.import',
    'payments.reconcile',
    'payments.post',
    'reminders.prepare',
    'reminders.preview',
    'reminders.approve', // Owns routine fee reminder campaigns
    'reminders.dispatch', // Owns routine fee reminder dispatch
    'reports.financial.read',
    'reports.operational.read',
    'audit.financial.read',
    'workflows.monitor',
  ]),
  SCHOOL_ADMIN: new Set<Permission>([
    'students.read',
    'students.create',
    'students.update',
    'admissions.manage',
    'parents.read',
    'parents.create',
    'parents.update',
    'consent.manage',
    'fees.read',
    'fees.import', // Admission / student fee onboarding CSV
    'reminders.prepare',
    'reminders.preview',
    'reports.operational.read',
  ]),
  TRANSPORT_MANAGER: new Set<Permission>([
    'reports.operational.read',
    'audit.read',
  ]),
  SYSTEM_ADMIN: new Set<Permission>([
    'audit.read', // Technical execution & exception logs only
    'workflows.monitor',
    'workflows.retry',
    'system.configure',
    'credentials.manage',
  ]),
};

const LEGACY_TO_PERMISSION: Record<LegacyCapability, Permission> = {
  view_bank_import: 'bank_statement.import',
  run_wf01_import: 'fees.import',
  run_wf02_reconcile: 'bank_statement.import',
  view_reconciliation: 'payments.reconcile',
  post_wf05_payment: 'payments.post',
  can_post_payment_amount: 'payments.post',
  run_wf03_analysis: 'fees.read',
  request_wf04_preview: 'reminders.preview',
  approve_dispatch_wf04: 'reminders.dispatch',
  generate_wf06_report: 'reports.financial.read',
  run_wf07_exceptions: 'workflows.monitor',
  retry_workflow_run: 'workflows.retry',
  view_audit_trail: 'audit.read',
};

export function normalizeUserRole(raw?: string | null): UserRole {
  const upper = (raw ?? '').trim().toUpperCase().replace(/[\s-]+/g, '_');
  if (upper === 'FINANCE_MANAGER' || upper === 'FINANCE') return 'FINANCE_MANAGER';
  if (upper === 'SYSTEM_ADMIN' || upper === 'SYS_ADMIN' || upper === 'IT_ADMIN') {
    return 'SYSTEM_ADMIN';
  }
  if (upper === 'TRANSPORT_MANAGER' || upper === 'TRANSPORT') {
    return 'TRANSPORT_MANAGER';
  }
  if (upper === 'SCHOOL_ADMIN' || upper === 'ADMINISTRATOR' || upper === 'ADMIN') {
    return 'SCHOOL_ADMIN';
  }
  return 'PRINCIPAL';
}

export function formatRoleLabel(role: UserRole): string {
  switch (role) {
    case 'PRINCIPAL':
      return 'PRINCIPAL';
    case 'FINANCE_MANAGER':
      return 'FINANCE MANAGER';
    case 'SCHOOL_ADMIN':
      return 'SCHOOL ADMIN';
    case 'TRANSPORT_MANAGER':
      return 'TRANSPORT MANAGER';
    case 'SYSTEM_ADMIN':
      return 'SYSTEM ADMIN';
  }
}

export function resolvePermission(capability: Capability): Permission {
  if ((LEGACY_TO_PERMISSION as Record<string, Permission>)[capability]) {
    return LEGACY_TO_PERMISSION[capability as LegacyCapability];
  }
  return capability as Permission;
}

/**
 * Evaluates role + granular permission + policy context (dual approval,
 * Principal >= ₹25k threshold, routine vs escalated reminder dispatch).
 */
export function hasPermission(
  role: UserRole,
  capability: Capability,
  context?: PermissionContext
): boolean {
  // Transport & Fleet operations: Principal and dedicated Transport Manager
  if (capability === 'transport.manage') {
    return role === 'PRINCIPAL' || role === 'TRANSPORT_MANAGER';
  }

  // Maintenance approvals separated from Transport Manager (Maker-Checker):
  // Routine requests: Principal or Finance Manager; High-priority / >= ₹10,000: Principal only
  if (capability === 'maintenance.approve') {
    return role === 'PRINCIPAL' || role === 'FINANCE_MANAGER';
  }

  // High-priority / major cost maintenance approvals restricted strictly to Principal
  if (capability === 'maintenance.approve_high') {
    return role === 'PRINCIPAL';
  }

  // Handle view-only Audit Trail access cleanly for both full & financial/technical scopes
  if (capability === 'view_audit_trail' || capability === 'audit.read') {
    return (
      ROLE_PERMISSIONS[role].has('audit.read') ||
      ROLE_PERMISSIONS[role].has('audit.financial.read')
    );
  }

  // Only roles that own operational or financial fee workflows can run WF03 ageing analysis
  if (capability === 'run_wf03_analysis') {
    return role === 'PRINCIPAL' || role === 'FINANCE_MANAGER' || role === 'SCHOOL_ADMIN';
  }

  // Only Principal, Finance Manager, or School Admin view Reconciliation Centre
  // (School Admin strictly has NO view on banking/reconciliation; Principal has summary + >=25k override)
  if (capability === 'view_reconciliation') {
    return role === 'PRINCIPAL' || role === 'FINANCE_MANAGER';
  }

  // Only System Admin, Finance Manager, or Principal can run WF07 exception scan
  if (capability === 'run_wf07_exceptions') {
    return role === 'SYSTEM_ADMIN' || role === 'FINANCE_MANAGER' || role === 'PRINCIPAL';
  }

  const perm = resolvePermission(capability);
  if (!ROLE_PERMISSIONS[role].has(perm)) {
    return false;
  }

  // Contextual policy enforcement
  if (perm === 'payments.post' && role === 'PRINCIPAL') {
    if (context?.isDualApproval) return true;
    if (context?.amount !== undefined) {
      return Number.isFinite(context.amount) && context.amount >= HIGH_VALUE_OVERRIDE_THRESHOLD;
    }
    return false;
  }

  if (perm === 'payments.post' && role === 'FINANCE_MANAGER') {
    // Ordinary bank postings allowed; dual-approval waivers/adjustments or gated >=25k items require Principal approval
    if (context?.isDualApproval && !context?.dualApprovalGranted) {
      return false;
    }
    return true;
  }

  if ((perm === 'reminders.approve' || perm === 'reminders.dispatch') && role === 'PRINCIPAL') {
    // Routine reminders belong to Finance Manager; Principal handles escalated / exceptional campaigns only
    return Boolean(context?.isEscalation);
  }

  return true;
}

export function getPermissionsForRole(role: UserRole): Permission[] {
  return Array.from(ROLE_PERMISSIONS[role]);
}

export function getDefaultRouteForRole(role: UserRole): string {
  if (role === 'SYSTEM_ADMIN') return '/workflows';
  if (role === 'TRANSPORT_MANAGER') return '/transport';
  return '/dashboard';
}
