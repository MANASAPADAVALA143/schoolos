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
          void queryClient.invalidateQueries({ queryKey: ['students'] });
          void queryClient.invalidateQueries({ queryKey: ['intelligence'] });
        }
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'payments',
          filter: `school_id=eq.${schoolId}`,
        },
        () => {
          void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
          void queryClient.invalidateQueries({ queryKey: ['student'] });
        }
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'reconciliations',
          filter: `school_id=eq.${schoolId}`,
        },
        () => {
          void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
          void queryClient.invalidateQueries({ queryKey: ['reconciliation'] });
          void queryClient.invalidateQueries({ queryKey: ['exceptions-badge'] });
        }
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'reminders',
          filter: `school_id=eq.${schoolId}`,
        },
        () => {
          void queryClient.invalidateQueries({ queryKey: ['reminders'] });
          void queryClient.invalidateQueries({ queryKey: ['exceptions-badge'] });
        }
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'workflow_runs',
          filter: `school_id=eq.${schoolId}`,
        },
        () => {
          void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
          void queryClient.invalidateQueries({ queryKey: ['workflow-runs'] });
        }
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'audit_logs',
          filter: `school_id=eq.${schoolId}`,
        },
        () => {
          void queryClient.invalidateQueries({ queryKey: ['audit-logs'] });
          void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
          void queryClient.invalidateQueries({ queryKey: ['intelligence'] });
          void queryClient.invalidateQueries({ queryKey: ['daily-reports-history'] });
        }
      )
      .subscribe();

    return () => {
      void client.removeChannel(channel);
    };
  }, [schoolId, queryClient]);
}
