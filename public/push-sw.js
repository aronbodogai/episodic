// Shows Episodic's reminders in the browser. The push service delivers each message already
// decrypted for this browser; src/services/reminders.web.ts encrypted it before upload.

self.addEventListener('push', (event) => {
  let message = {};
  try {
    message = event.data ? event.data.json() : {};
  } catch {
    // A message that isn't JSON still gets a generic notification below.
  }
  event.waitUntil(
    self.registration.showNotification(message.title || 'Episodic', {
      body: message.body || '',
      tag: message.tag,
      icon: '/icon-192.png',
      data: { url: message.url || '/' },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || '/', self.location.origin).href;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const open = windows.find((client) => new URL(client.url).origin === self.location.origin);
      if (open) return open.focus();
      return self.clients.openWindow(url);
    })(),
  );
});
