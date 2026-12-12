import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { getSupabaseClient, USE_MOCKS } from '@/lib/supabase';

export function useDashboardRealtime(schoolId: string) {
  const queryClient = useQueryClient();

  useEffect(() => {
    if (USE_MOCKS) return;

    const client = getSupabaseClient();
    const channel = client
      .channel(`school-os-realtime-${schoolId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'fee_invoices' },
        () => {
          void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
          void queryClient.invalidateQueries({ queryKey: ['command-center'] });
          void queryClient.invalidateQueries({ queryKey: ['fee-ledger'] });
          void queryClient.invalidateQueries({ queryKey: ['students'] });
          void queryClient.invalidateQueries({ queryKey: ['intelligence'] });
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'payments', filter: `school_id=eq.${schoolId}` },
        () => {
          void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
          void queryClient.invalidateQueries({ queryKey: ['command-center'] });
          void queryClient.invalidateQueries({ queryKey: ['student'] });
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'reconciliations', filter: `school_id=eq.${schoolId}` },
        () => {
          void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
          void queryClient.invalidateQueries({ queryKey: ['reconciliation'] });
          void queryClient.invalidateQueries({ queryKey: ['exceptions-badge'] });
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'system_alerts', filter: `school_id=eq.${schoolId}` },
        () => {
          void queryClient.invalidateQueries({ queryKey: ['system-alerts'] });
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'vendor_invoices', filter: `school_id=eq.${schoolId}` },
        () => {
          void queryClient.invalidateQueries({ queryKey: ['vendor-payables'] });
          void queryClient.invalidateQueries({ queryKey: ['command-center'] });
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'budgets', filter: `school_id=eq.${schoolId}` },
        () => {
          void queryClient.invalidateQueries({ queryKey: ['budgets'] });
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'vehicles', filter: `school_id=eq.${schoolId}` },
        () => {
          void queryClient.invalidateQueries({ queryKey: ['transport'] });
          void queryClient.invalidateQueries({ queryKey: ['command-center'] });
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'workflow_runs', filter: `school_id=eq.${schoolId}` },
        () => {
          void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
          void queryClient.invalidateQueries({ queryKey: ['command-center'] });
          void queryClient.invalidateQueries({ queryKey: ['workflow-runs'] });
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'audit_logs', filter: `school_id=eq.${schoolId}` },
        () => {
          void queryClient.invalidateQueries({ queryKey: ['audit-logs'] });
          void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
        }
      )
      .subscribe();

    return () => {
      void client.removeChannel(channel);
    };
  }, [schoolId, queryClient]);
}
