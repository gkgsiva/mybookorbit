/* Fork: shows push messages while BookOrbit is closed. Loaded by the generated service worker. */
self.addEventListener('push', (event) => {
  let message = null
  try {
    message = event.data?.json()
  } catch {
    // Browsers withdraw the permission when a push shows nothing, so an unreadable one still shows.
  }
  const title = message?.title || 'BookOrbit'
  event.waitUntil(
    self.registration.showNotification(title, {
      body: message?.body ?? undefined,
      tag: message?.tag,
      icon: '/pwa-192x192.png',
      badge: '/pwa-64x64.png',
      data: { url: message?.url ?? '/' },
    }),
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const url = new URL(event.notification.data?.url ?? '/', self.location.origin)
  if (url.origin !== self.location.origin) return
  event.waitUntil(open(url))
})

async function open(url) {
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
  const app = windows.find((client) => client.focused) ?? windows[0]
  if (!app) return self.clients.openWindow(url.href)
  // The app moves there itself, because loading the page anew would stop an audiobook that is playing.
  app.postMessage({ type: 'bookorbit:open', path: url.pathname + url.search })
  return app.focus()
}
