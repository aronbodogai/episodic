import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { Button, Field, Group, Notice, Row, Screen, Section, Segmented, ToggleRow, Txt } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { collectDiagnostics, describeDiagnostics } from '@/services/diagnostics';
import { feedbackAvailable, loadDraft, saveDraft, sendFeedback, type FeedbackType } from '@/services/feedback';
import { useAppState } from '@/state/app-state';

export default function FeedbackScreen() {
  const { settings, account } = useAppState();
  const [type, setType] = useState<FeedbackType>('bug');
  // Set when the form was opened from a show or movie.
  const params = useLocalSearchParams<{ about?: string }>();
  const [about, setAbout] = useState(params.about?.slice(0, 200) || null);
  const [text, setText] = useState(loadDraft);
  const [email, setEmail] = useState(account?.email ?? '');
  const [withDiagnostics, setWithDiagnostics] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sentId, setSentId] = useState<string | null>(null);
  const diagnostics = collectDiagnostics(settings.region);

  function changeText(next: string) {
    setText(next);
    saveDraft(next);
  }

  async function send() {
    setSending(true);
    setError(null);
    try {
      const id = await sendFeedback({
        type,
        text: text.trim(),
        email: email.trim() || null,
        diagnostics: withDiagnostics ? diagnostics : null,
        about,
      });
      saveDraft('');
      setText('');
      setSentId(id);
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

  if (sentId) {
    return (
      <Screen>
        <View accessibilityLiveRegion="polite" style={{ gap: Spacing.two }}>
          <Txt variant="title">Thanks, it’s sent</Txt>
          <Txt color="textSecondary">
            {email.trim() ? `If there's something to ask or tell you, the answer goes to ${email.trim()}.` : 'It helps make Episodic better.'}
          </Txt>
          <Txt variant="footnote" color="textSecondary">
            Report {sentId}
          </Txt>
        </View>
        <Button title="Done" onPress={() => (router.canGoBack() ? router.back() : router.replace('/settings'))} />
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
        onChangeText={changeText}
        placeholder={type === 'bug' ? 'What happened, and what did you expect?' : 'What would make Episodic better for you?'}
        accessibilityLabel="Your feedback"
        maxLength={4000}
      />
      <Group>
        {about ? (
          <Row title={about} subtitle="The report is about this" right={<Button small variant="plain" title="Remove" onPress={() => setAbout(null)} />} />
        ) : null}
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
          Only what you see here is sent. Your library is never included. We use AI (Claude by Anthropic) to look into reports, without your email address.
        </Txt>
      </View>
    </Screen>
  );
}
