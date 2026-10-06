import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Button, Field, Group, Notice, Row, Screen, Section, Segmented, ToggleRow, Txt } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { collectDiagnostics, describeDiagnostics } from '@/services/diagnostics';
import { feedbackAvailable, sendFeedback, type FeedbackType } from '@/services/feedback';
import { useAppState } from '@/state/app-state';

const MAX_SCREENSHOT_BASE64 = 2_000_000;

export default function FeedbackScreen() {
  const { settings, account } = useAppState();
  const [type, setType] = useState<FeedbackType>('bug');
  const [text, setText] = useState('');
  const [email, setEmail] = useState(account?.email ?? '');
  const [withDiagnostics, setWithDiagnostics] = useState(true);
  const [screenshot, setScreenshot] = useState<{ uri: string; base64: string; mimeType: string } | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const diagnostics = collectDiagnostics(settings.region);

  async function attach() {
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.5, base64: true });
    if (result.canceled) return;
    const asset = result.assets[0];
    if (!asset.base64) return;
    if (asset.base64.length > MAX_SCREENSHOT_BASE64) {
      setError('That image is too large. Pick a screenshot instead of a photo.');
      return;
    }
    setScreenshot({ uri: asset.uri, base64: asset.base64, mimeType: asset.mimeType ?? 'image/jpeg' });
  }

  async function send() {
    setSending(true);
    setError(null);
    try {
      await sendFeedback({
        type,
        text: text.trim(),
        email: email.trim() || null,
        diagnostics: withDiagnostics ? diagnostics : null,
        screenshot: screenshot ? { base64: screenshot.base64, mimeType: screenshot.mimeType } : null,
      });
      router.replace('/feedback/reports');
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't send. Try again.");
    } finally {
      setSending(false);
    }
  }

  if (!feedbackAvailable()) {
    return (
      <Screen>
        <Notice text="Feedback isn't available in this build yet." />
      </Screen>
    );
  }

  return (
    <Screen>
      <Segmented
        options={[
          { value: 'bug', label: 'Report a bug' },
          { value: 'idea', label: 'Suggest a feature' },
        ]}
        value={type}
        onChange={setType}
      />
      <Field
        multiline
        value={text}
        onChangeText={setText}
        placeholder={type === 'bug' ? 'What happened, and what did you expect?' : 'What would make Episodic better for you?'}
        accessibilityLabel="Your feedback"
        maxLength={4000}
      />
      <Group>
        {screenshot ? (
          <Row
            left={<Image source={{ uri: screenshot.uri }} style={styles.thumb} />}
            title="Screenshot attached"
            right={<Button small variant="plain" title="Remove" onPress={() => setScreenshot(null)} />}
          />
        ) : (
          <Row title="Attach a screenshot" onPress={attach} chevron />
        )}
        <ToggleRow
          title="Include diagnostics"
          subtitle={describeDiagnostics(diagnostics)}
          value={withDiagnostics}
          onValueChange={setWithDiagnostics}
        />
      </Group>
      <Section title="Email for a reply (optional)">
        <Field
          value={email}
          onChangeText={setEmail}
          placeholder="you@example.com"
          keyboardType="email-address"
          autoCapitalize="none"
          autoCorrect={false}
          accessibilityLabel="Email for a reply"
        />
      </Section>
      {error ? <Notice text={error} tone="error" /> : null}
      <View style={{ gap: Spacing.two }}>
        <Button title="Send" onPress={send} loading={sending} disabled={text.trim().length < 5} />
        <Txt variant="footnote" color="textSecondary">
          Only what you see here is sent. Your library is never included.
        </Txt>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  thumb: { width: 30, height: 52, borderRadius: 5 },
});
