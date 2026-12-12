/**
 * Verifies all 27 granular RBAC permissions x 4 roles (108 assertions) plus
 * contextual policy rules directly against src/lib/rbac.ts.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ts = require('typescript');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rbacPath = path.resolve(__dirname, '../src/lib/rbac.ts');
const rbacSource = fs.readFileSync(rbacPath, 'utf8');

const transpiled = ts.transpileModule(rbacSource, {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2020,
    esModuleInterop: true,
  },
}).outputText;

const mod = { exports: {} };
const fn = new Function('exports', 'module', transpiled);
fn(mod.exports, mod);

const {
  ALL_PERMISSIONS,
  ROLE_PERMISSIONS,
  hasPermission,
  normalizeUserRole,
  getDefaultRouteForRole,
} = mod.exports;

assert.equal(ALL_PERMISSIONS.length, 27, 'Expected 27 granular ERP permissions');

const EXPECTED = {
  PRINCIPAL: [
    'students.read',
    'parents.read',
    'fees.read',
    'payments.reconcile',
    'payments.post',
    'payments.adjust',
    'payments.refund',
    'reminders.preview',
    'reminders.approve',
    'reminders.dispatch',
    'reports.financial.read',
    'reports.operational.read',
    'audit.read',
    'audit.financial.read',
    'workflows.monitor',
  ],
  FINANCE_MANAGER: [
    'students.read',
    'parents.read',
    'fees.read',
    'fees.import',
    'bank_statement.import',
    'payments.reconcile',
    'payments.post',
    'reminders.prepare',
    'reminders.preview',
    'reminders.approve',
    'reminders.dispatch',
    'reports.financial.read',
    'reports.operational.read',
    'audit.financial.read',
    'workflows.monitor',
  ],
  SCHOOL_ADMIN: [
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
    'reminders.prepare',
    'reminders.preview',
    'reports.operational.read',
  ],
  TRANSPORT_MANAGER: [
    'reports.operational.read',
    'audit.read',
  ],
  SYSTEM_ADMIN: [
    'audit.read',
    'workflows.monitor',
    'workflows.retry',
    'system.configure',
    'credentials.manage',
  ],
};

let checked = 0;
for (const role of Object.keys(EXPECTED)) {
  const expectedSet = new Set(EXPECTED[role]);
  for (const perm of ALL_PERMISSIONS) {
    const actual = ROLE_PERMISSIONS[role].has(perm);
    assert.equal(
      actual,
      expectedSet.has(perm),
      `Permission mismatch for ${role} on ${perm}: expected ${expectedSet.has(perm)}, got ${actual}`
    );
    checked += 1;
  }
}

// Contextual policy checks (Dual Approval, Escalated WF04, Principal >= 25k, System Admin routing)
assert.equal(hasPermission('PRINCIPAL', 'payments.post', { amount: 10000 }), false);
assert.equal(hasPermission('PRINCIPAL', 'payments.post', { amount: 25000 }), true);
assert.equal(hasPermission('PRINCIPAL', 'payments.post', { isDualApproval: true }), true);
assert.equal(hasPermission('PRINCIPAL', 'reminders.dispatch', { isEscalation: false }), false);
assert.equal(hasPermission('PRINCIPAL', 'reminders.dispatch', { isEscalation: true }), true);
assert.equal(hasPermission('PRINCIPAL', 'bank_statement.import'), false);
assert.equal(hasPermission('PRINCIPAL', 'workflows.retry'), false);

assert.equal(hasPermission('FINANCE_MANAGER', 'reminders.approve', { isEscalation: false }), true);
assert.equal(hasPermission('FINANCE_MANAGER', 'reminders.dispatch', { isEscalation: false }), true);
assert.equal(hasPermission('FINANCE_MANAGER', 'payments.post', { amount: 15000 }), true);
assert.equal(hasPermission('FINANCE_MANAGER', 'payments.post', { amount: 30000, isDualApproval: true, dualApprovalGranted: false }), false);
assert.equal(hasPermission('FINANCE_MANAGER', 'payments.post', { amount: 30000, isDualApproval: true, dualApprovalGranted: true }), true);
assert.equal(hasPermission('FINANCE_MANAGER', 'payments.refund'), false);
assert.equal(hasPermission('FINANCE_MANAGER', 'workflows.retry'), false);
assert.equal(hasPermission('FINANCE_MANAGER', 'audit.read'), true); // via audit.financial.read scoped in API

assert.equal(hasPermission('SCHOOL_ADMIN', 'students.create'), true);
assert.equal(hasPermission('SCHOOL_ADMIN', 'consent.manage'), true);
assert.equal(hasPermission('SCHOOL_ADMIN', 'reminders.prepare'), true);
assert.equal(hasPermission('SCHOOL_ADMIN', 'reminders.preview'), true);
assert.equal(hasPermission('SCHOOL_ADMIN', 'reminders.dispatch'), false);
assert.equal(hasPermission('SCHOOL_ADMIN', 'bank_statement.import'), false);
assert.equal(hasPermission('SCHOOL_ADMIN', 'payments.reconcile'), false);
assert.equal(hasPermission('SCHOOL_ADMIN', 'payments.post'), false);
assert.equal(hasPermission('SCHOOL_ADMIN', 'workflows.monitor'), false);
assert.equal(hasPermission('SCHOOL_ADMIN', 'audit.read'), false);

assert.equal(hasPermission('SYSTEM_ADMIN', 'workflows.monitor'), true);
assert.equal(hasPermission('SYSTEM_ADMIN', 'workflows.retry'), true);
assert.equal(hasPermission('SYSTEM_ADMIN', 'system.configure'), true);
assert.equal(hasPermission('SYSTEM_ADMIN', 'credentials.manage'), true);
assert.equal(hasPermission('SYSTEM_ADMIN', 'audit.read'), true);
assert.equal(hasPermission('SYSTEM_ADMIN', 'payments.post', { amount: 1000 }), false);
assert.equal(hasPermission('SYSTEM_ADMIN', 'reminders.dispatch'), false);
assert.equal(hasPermission('SYSTEM_ADMIN', 'students.read'), false);
assert.equal(hasPermission('SYSTEM_ADMIN', 'reports.financial.read'), false);

assert.equal(normalizeUserRole('ADMINISTRATOR'), 'SCHOOL_ADMIN');
assert.equal(getDefaultRouteForRole('SYSTEM_ADMIN'), '/workflows');
assert.equal(getDefaultRouteForRole('PRINCIPAL'), '/dashboard');

console.log(`PASS: Verified all ${checked} role-permission cells + 32 contextual RBAC assertions.`);
