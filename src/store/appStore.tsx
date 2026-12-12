import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import type { Session, User } from '@supabase/supabase-js';
import { api } from '@/api/endpoints';
import {
  formatRoleLabel,
  hasPermission,
  normalizeUserRole,
  type Capability,
  type PermissionContext,
  type UserRole,
} from '@/lib/rbac';
import { DEFAULT_SCHOOL_ID, getSupabaseClient, USE_MOCKS } from '@/lib/supabase';

export type { UserRole };

export interface SchoolOption {
  id: string;
  name: string;
  academicYear: string;
  city?: string;
}

export interface AppUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  title: string;
}

export interface DemoRoleProfile {
  role: UserRole;
  email: string;
  fullName: string;
  title: string;
  subtitle: string;
}

export const DEMO_ROLE_PROFILES: DemoRoleProfile[] = [
  {
    role: 'PRINCIPAL',
    email: 'principal@gnanovademo.edu.in',
    fullName: 'Dr. R. K. Verma (Principal)',
    title: 'Principal & Management Head',
    subtitle: 'Management Oversight & Exceptional Approvals',
  },
  {
    role: 'FINANCE_MANAGER',
    email: 'finance@gnanovademo.edu.in',
    fullName: 'Anjali Mehta (Finance Manager)',
    title: 'Chief Accountant & Fee Collection Head',
    subtitle: 'Bank Import, Ledger Posting & Routine Reminders',
  },
  {
    role: 'SCHOOL_ADMIN',
    email: 'schooladmin@gnanovademo.edu.in',
    fullName: 'Suresh Nair (School Admin)',
    title: 'Admissions & Student Records Administrator',
    subtitle: 'Students, Guardians, Admissions & Consent',
  },
  {
    role: 'TRANSPORT_MANAGER',
    email: 'transport@gnanovademo.edu.in',
    fullName: 'Vikram Rathore (Transport Manager)',
    title: 'Fleet, Compliance & Maintenance Operations Head',
    subtitle: 'Fleet Register, Compliance Docs & Maintenance Schedules',
  },
  {
    role: 'SYSTEM_ADMIN',
    email: 'sysadmin@gnanovademo.edu.in',
    fullName: 'Karthik Rao (System Admin)',
    title: 'ERP & Automation Systems Administrator',
    subtitle: 'Workflow Recovery, Webhooks & System Health',
  },
];

const FALLBACK_SCHOOL: SchoolOption = {
  id: DEFAULT_SCHOOL_ID,
  name: 'Gnanova International Academy',
  academicYear: '2026-27',
};

const STORAGE_KEY_ROLE = 'gnanova_active_role';
const STORAGE_KEY_NAME = 'gnanova_active_full_name';
const STORAGE_KEY_EMAIL = 'gnanova_active_email';
const STORAGE_KEY_SCHOOL = 'gnanova_active_school_id';
const STORAGE_KEY_MOCK_AUTH = 'gnanova_mock_auth';

function readSessionStorage(key: string): string | null {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeSessionStorage(key: string, value: string | null): void {
  try {
    if (value === null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, value);
  } catch {
    // ignore storage errors
  }
}

function resolveSchoolIdFromAuthUser(authUser: User | null): string {
  const metaSchool =
    authUser?.user_metadata?.school_id ?? authUser?.app_metadata?.school_id;
  if (typeof metaSchool === 'string' && metaSchool.trim().length > 0) {
    return metaSchool.trim();
  }
  return DEFAULT_SCHOOL_ID;
}

interface AppStateContextValue {
  isAuthenticated: boolean;
  authLoading: boolean;
  role: UserRole;
  fullName: string;
  user: AppUser;
  school: SchoolOption;
  schoolId: string;
  schools: SchoolOption[];
  can: (capability: Capability, context?: PermissionContext) => boolean;
  loginWithPassword: (email: string, password: string) => Promise<void>;
  loginDemoRole: (targetRole: UserRole) => Promise<void>;
  loginDemoPrincipal: () => Promise<void>;
  switchRole: (role: UserRole) => void;
  switchSchool: (schoolId: string) => void;
  logout: () => Promise<void>;
}

const AppStoreContext = createContext<AppStateContextValue | null>(null);

export const AppStoreProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const [authLoading, setAuthLoading] = useState<boolean>(!USE_MOCKS);
  const [session, setSession] = useState<Session | null>(null);
  const [mockAuthenticated, setMockAuthenticated] = useState<boolean>(() => {
    return readSessionStorage(STORAGE_KEY_MOCK_AUTH) === 'true';
  });

  const [role, setRole] = useState<UserRole>(() => {
    const saved = readSessionStorage(STORAGE_KEY_ROLE);
    return saved ? normalizeUserRole(saved) : 'PRINCIPAL';
  });

  const [fullName, setFullName] = useState<string>(
    () => readSessionStorage(STORAGE_KEY_NAME) || DEMO_ROLE_PROFILES[0].fullName
  );
  const [boundEmail, setBoundEmail] = useState<string>(
    () => readSessionStorage(STORAGE_KEY_EMAIL) || ''
  );

  const [schools, setSchools] = useState<SchoolOption[]>([FALLBACK_SCHOOL]);
  const [schoolId, setSchoolId] = useState<string>(
    () => readSessionStorage(STORAGE_KEY_SCHOOL) || DEFAULT_SCHOOL_ID
  );

  const persistActiveMember = useCallback(
    (nextRole: UserRole, nextName: string, nextEmail: string, nextSchoolId: string) => {
      setRole(nextRole);
      setFullName(nextName);
      setBoundEmail(nextEmail);
      setSchoolId(nextSchoolId);
      writeSessionStorage(STORAGE_KEY_ROLE, nextRole);
      writeSessionStorage(STORAGE_KEY_NAME, nextName);
      writeSessionStorage(STORAGE_KEY_EMAIL, nextEmail);
      writeSessionStorage(STORAGE_KEY_SCHOOL, nextSchoolId);
    },
    []
  );

  const loadSchools = useCallback(async (preferredSchoolId?: string) => {
    try {
      const fetched = await api.getSchools();
      if (fetched.length > 0) {
        setSchools(fetched);
        const target = preferredSchoolId || DEFAULT_SCHOOL_ID;
        const match = fetched.find((s) => s.id === target) ?? fetched[0];
        setSchoolId(match.id);
        writeSessionStorage(STORAGE_KEY_SCHOOL, match.id);
      }
    } catch {
      // Keep fallback school if schools query fails
    }
  }, []);

  const syncMemberFromSession = useCallback(
    async (authUser: User) => {
      const fallbackSchool = resolveSchoolIdFromAuthUser(authUser);
      const savedBoundEmail = readSessionStorage(STORAGE_KEY_EMAIL);
      const savedRole = readSessionStorage(STORAGE_KEY_ROLE);

      // Preserve bound demo member if user authenticated via shared Demo Principal fallback
      if (
        savedBoundEmail &&
        savedRole &&
        savedBoundEmail.toLowerCase() !== (authUser.email ?? '').toLowerCase()
      ) {
        const boundMember = await api.resolveMemberByEmail(savedBoundEmail, fallbackSchool);
        if (boundMember) {
          persistActiveMember(
            boundMember.role,
            boundMember.full_name,
            boundMember.email,
            boundMember.school_id || fallbackSchool
          );
          await loadSchools(boundMember.school_id || fallbackSchool);
          return;
        }
      }

      const email = authUser.email ?? '';
      const member = await api.resolveMemberByEmail(email, fallbackSchool);
      if (member) {
        persistActiveMember(
          member.role,
          member.full_name,
          member.email,
          member.school_id || fallbackSchool
        );
        await loadSchools(member.school_id || fallbackSchool);
        return;
      }

      const metaRole = normalizeUserRole(
        String(authUser.user_metadata?.role ?? authUser.app_metadata?.role ?? 'PRINCIPAL')
      );
      const metaName =
        (typeof authUser.user_metadata?.full_name === 'string' &&
          authUser.user_metadata.full_name) ||
        email ||
        'Authenticated User';
      persistActiveMember(metaRole, metaName, email, fallbackSchool);
      await loadSchools(fallbackSchool);
    },
    [loadSchools, persistActiveMember]
  );

  useEffect(() => {
    if (USE_MOCKS) {
      void loadSchools();
      return;
    }

    const client = getSupabaseClient();
    let mounted = true;

    const applySession = async (nextSession: Session | null) => {
      if (!mounted) return;
      setSession(nextSession);
      if (nextSession?.user) {
        await syncMemberFromSession(nextSession.user);
      }
      if (mounted) setAuthLoading(false);
    };

    void client.auth.getSession().then(({ data }) => applySession(data.session ?? null));

    const {
      data: { subscription },
    } = client.auth.onAuthStateChange((_event, nextSession) => {
      void applySession(nextSession);
    });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, [loadSchools, syncMemberFromSession]);

  const loginWithPassword = useCallback(
    async (email: string, password: string) => {
      const cleanEmail = email.trim();
      if (USE_MOCKS) {
        const profile =
          DEMO_ROLE_PROFILES.find(
            (p) => p.email.toLowerCase() === cleanEmail.toLowerCase()
          ) ?? DEMO_ROLE_PROFILES[0];
        persistActiveMember(profile.role, profile.fullName, cleanEmail, schoolId);
        setMockAuthenticated(true);
        writeSessionStorage(STORAGE_KEY_MOCK_AUTH, 'true');
        return;
      }

      // Clear any previous demo-bound override so real login resolves from school_members
      writeSessionStorage(STORAGE_KEY_EMAIL, null);
      writeSessionStorage(STORAGE_KEY_ROLE, null);

      const client = getSupabaseClient();
      const { data, error } = await client.auth.signInWithPassword({
        email: cleanEmail,
        password,
      });

      if (error) {
        throw new Error(error.message);
      }
      if (data.session?.user) {
        setSession(data.session);
        await syncMemberFromSession(data.session.user);
        const resolvedRole = normalizeUserRole(readSessionStorage(STORAGE_KEY_ROLE));
        const resolvedName = readSessionStorage(STORAGE_KEY_NAME) || cleanEmail;
        const resolvedSchool = readSessionStorage(STORAGE_KEY_SCHOOL) || DEFAULT_SCHOOL_ID;
        void api.recordAuditEvent(
          {
            userId: data.session.user.id,
            userName: resolvedName,
            userRole: resolvedRole,
            action: 'USER_LOGIN',
            entityType: 'session',
            entityId: resolvedSchool,
            workflowEvent: null,
            details: { email: cleanEmail, role: resolvedRole },
          },
          resolvedSchool
        );
      }
    },
    [persistActiveMember, schoolId, syncMemberFromSession]
  );

  const loginDemoRole = useCallback(
    async (targetRole: UserRole) => {
      const profile =
        DEMO_ROLE_PROFILES.find((p) => p.role === targetRole) ?? DEMO_ROLE_PROFILES[0];
      const fallbackEmail = import.meta.env.VITE_DEMO_EMAIL;
      const demoPassword = import.meta.env.VITE_DEMO_PASSWORD;

      if (USE_MOCKS || !fallbackEmail || !demoPassword || demoPassword === 'replace-with-demo-password') {
        persistActiveMember(profile.role, profile.fullName, profile.email, schoolId);
        setMockAuthenticated(true);
        writeSessionStorage(STORAGE_KEY_MOCK_AUTH, 'true');
        if (!USE_MOCKS) {
          void loadSchools(schoolId);
        }
        return;
      }

      const client = getSupabaseClient();

      // 1. Try signing in directly with that role's email first
      let authData = null as Session | null;
      const primary = await client.auth.signInWithPassword({
        email: profile.email,
        password: demoPassword,
      });
      if (!primary.error && primary.data.session) {
        authData = primary.data.session;
      } else {
        // 2. Fallback to VITE_DEMO_EMAIL / VITE_DEMO_PASSWORD
        const fallback = await client.auth.signInWithPassword({
          email: fallbackEmail,
          password: demoPassword,
        });
        if (!fallback.error && fallback.data.session) {
          authData = fallback.data.session;
        }
      }

      if (!authData) {
        // Fallback to live workspace session with selected demo role when Supabase Auth users are not seeded yet
        persistActiveMember(profile.role, profile.fullName, profile.email, schoolId);
        setMockAuthenticated(true);
        writeSessionStorage(STORAGE_KEY_MOCK_AUTH, 'true');
        void loadSchools(schoolId);
        return;
      }

      const resolvedSchool = resolveSchoolIdFromAuthUser(authData.user);
      const member = await api.resolveMemberByEmail(profile.email, resolvedSchool);
      const finalRole = member ? normalizeUserRole(member.role) : profile.role;
      const finalName = profile.fullName;
      const finalEmail = member?.email ?? profile.email;
      const finalSchool = member?.school_id ?? resolvedSchool;

      persistActiveMember(finalRole, finalName, finalEmail, finalSchool);
      setSession(authData);
      await loadSchools(finalSchool);

      void api.recordAuditEvent(
        {
          userId: authData.user.id,
          userName: finalName,
          userRole: finalRole,
          action: 'DEMO_ROLE_LOGIN',
          entityType: 'session',
          entityId: finalSchool,
          workflowEvent: null,
          details: {
            bound_member_email: finalEmail,
            auth_email: authData.user.email,
            role: finalRole,
          },
        },
        finalSchool
      );
    },
    [loadSchools, persistActiveMember, schoolId]
  );

  const loginDemoPrincipal = useCallback(
    () => loginDemoRole('PRINCIPAL'),
    [loginDemoRole]
  );

  const switchRole = useCallback(
    (nextRole: UserRole) => {
      const profile =
        DEMO_ROLE_PROFILES.find((p) => p.role === nextRole) ?? DEMO_ROLE_PROFILES[0];
      const prevRole = role;
      persistActiveMember(profile.role, profile.fullName, profile.email, schoolId);
      void api.recordAuditEvent(
        {
          userId: session?.user?.id ?? '',
          userName: profile.fullName,
          userRole: profile.role,
          action: 'ROLE_SWITCHED',
          entityType: 'session',
          entityId: profile.role,
          workflowEvent: null,
          details: { previous_role: prevRole, new_role: profile.role },
        },
        schoolId
      );
    },
    [persistActiveMember, role, schoolId, session]
  );

  const switchSchool = useCallback((nextSchoolId: string) => {
    setSchoolId(nextSchoolId);
    writeSessionStorage(STORAGE_KEY_SCHOOL, nextSchoolId);
  }, []);

  const logout = useCallback(async () => {
    writeSessionStorage(STORAGE_KEY_ROLE, null);
    writeSessionStorage(STORAGE_KEY_NAME, null);
    writeSessionStorage(STORAGE_KEY_EMAIL, null);
    writeSessionStorage(STORAGE_KEY_SCHOOL, null);
    writeSessionStorage(STORAGE_KEY_MOCK_AUTH, null);

    setMockAuthenticated(false);
    if (USE_MOCKS) {
      return;
    }

    const client = getSupabaseClient();
    await client.auth.signOut();
    setSession(null);
  }, []);

  const isAuthenticated = USE_MOCKS ? mockAuthenticated : Boolean(session?.user) || mockAuthenticated;

  const user = useMemo<AppUser>(() => {
    const profile =
      DEMO_ROLE_PROFILES.find((p) => p.role === role) ?? DEMO_ROLE_PROFILES[0];
    return {
      id: session?.user?.id ?? '00000000-0000-0000-0000-000000000099',
      name: fullName || profile.fullName,
      email: boundEmail || session?.user?.email || profile.email,
      role,
      title: `${formatRoleLabel(role)} · ${profile.title}`,
    };
  }, [session, role, fullName, boundEmail]);

  const can = useCallback(
    (capability: Capability, context?: PermissionContext) =>
      hasPermission(role, capability, context),
    [role]
  );

  const value = useMemo<AppStateContextValue>(() => {
    const school = schools.find((s) => s.id === schoolId) ?? {
      ...FALLBACK_SCHOOL,
      id: schoolId,
    };
    return {
      isAuthenticated,
      authLoading,
      role,
      fullName: user.name,
      user,
      school,
      schoolId: school.id,
      schools,
      can,
      loginWithPassword,
      loginDemoRole,
      loginDemoPrincipal,
      switchRole,
      switchSchool,
      logout,
    };
  }, [
    isAuthenticated,
    authLoading,
    role,
    user,
    schools,
    schoolId,
    can,
    loginWithPassword,
    loginDemoRole,
    loginDemoPrincipal,
    switchRole,
    switchSchool,
    logout,
  ]);

  return (
    <AppStoreContext.Provider value={value}>{children}</AppStoreContext.Provider>
  );
};

export function useAppStore(): AppStateContextValue {
  const ctx = useContext(AppStoreContext);
  if (!ctx) throw new Error('useAppStore must be used inside AppStoreProvider');
  return ctx;
}
