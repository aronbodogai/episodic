import { StyleSheet, View } from 'react-native';

import { Badge, Button, Notice, Screen, Txt } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

function Plan({ name, badge, current, items }: { name: string; badge?: string; current?: boolean; items: string[] }) {
  const theme = useTheme();
  return (
    <View style={[styles.plan, { borderColor: current ? theme.text : theme.line }]}>
      <View style={styles.planHead}>
        <Txt variant="title">{name}</Txt>
        {badge ? <Badge label={badge} filled={!current} /> : null}
      </View>
      {items.map((item) => (
        <View key={item} style={styles.item}>
          <Txt color="tint">✓</Txt>
          <Txt style={{ flex: 1 }}>{item}</Txt>
        </View>
      ))}
    </View>
  );
}

export default function PlansScreen() {
  return (
    <Screen>
      <Plan
        name="Free"
        badge="CURRENT"
        current
        items={['Track shows and movies', 'Reminders on this device', 'Nearby sync between your devices', 'Export and import files']}
      />
      <Plan
        name="Plus"
        badge="SOON"
        items={['Automatic cloud sync', 'Web app with your library', 'Alerts for new seasons and cancellations', 'Calendar feed']}
      />
      <Notice text="Plus isn't available yet. Everything on the Free plan keeps working without an account." />
      <Button title="Start Plus" disabled />
    </Screen>
  );
}

const styles = StyleSheet.create({
  plan: { borderWidth: 1.5, borderRadius: 16, padding: Spacing.three, gap: Spacing.two },
  planHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  item: { flexDirection: 'row', gap: Spacing.two },
});
