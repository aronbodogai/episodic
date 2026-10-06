import { router } from 'expo-router';
import { useEffect, useState } from 'react';

import { formatDate } from '@/components/format';
import { Button, EmptyState, Group, Pill, Row, Screen } from '@/components/ui';
import { toDateString } from '@/core/dates';
import { loadReports, refreshReports, type FeedbackReport } from '@/services/feedback';

function statusLabel(r: FeedbackReport): string {
  switch (r.status) {
    case 'planned':
      return 'Planned';
    case 'fixed':
      return r.fixedIn ? `Fixed in ${r.fixedIn}` : 'Fixed';
    case 'closed':
      return 'Closed';
    default:
      return 'Received';
  }
}

export default function ReportsScreen() {
  const [reports, setReports] = useState(loadReports);
  const [refreshing, setRefreshing] = useState(false);

  async function refresh() {
    setRefreshing(true);
    try {
      setReports(await refreshReports());
    } finally {
      setRefreshing(false);
    }
  }

  useEffect(() => {
    refreshReports().then(setReports, () => {});
  }, []);

  return (
    <Screen refreshing={refreshing} onRefresh={refresh}>
      {reports.length === 0 ? (
        <EmptyState
          title="No reports yet"
          message="Bugs you report and features you suggest show up here with their status."
          actionTitle="Send feedback"
          onAction={() => router.replace('/feedback')}
        />
      ) : (
        <>
          <Group>
            {reports.map((r) => (
              <Row
                key={r.number}
                title={r.title}
                subtitle={`${r.type === 'bug' ? 'Bug' : 'Idea'} · #${r.number} · ${formatDate(toDateString(new Date(r.createdAt)))}`}
                right={<Pill label={statusLabel(r)} dashed={r.status === 'received'} />}
              />
            ))}
          </Group>
          <Button title="Send another" variant="secondary" onPress={() => router.push('/feedback')} />
        </>
      )}
    </Screen>
  );
}
