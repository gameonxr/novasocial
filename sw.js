// ═══════════════════════════════════════════════════════════════
// NovaSocial Service Worker
// Phase 0: install/activate + basic offline cache
// Phase 3: push event handler + notificationclick handler
// ═══════════════════════════════════════════════════════════════

// Cache versioning: CACHE_VERSION changes only when the cache schema or policy
// changes. RELEASE_ID is stamped at release time by scripts/stamp-sw-release.js
// as a 14-digit UTC timestamp (YYYYMMDDHHMMSS). The placeholder below is never
// deployable: scripts/stamp-sw-release.js --check rejects it, and the release
// contract harness verifies that guard in both states.
// History: v1 -> v2 (2026-09-30 cache-poison repair); v3 (Phase 2 install
// verification + release-time stamping).
const CACHE_VERSION = 3;
const RELEASE_ID = '00000000000000'; // stamped by scripts/stamp-sw-release.js
const CACHE_NAME = 'novasocial-v' + CACHE_VERSION + '-' + RELEASE_ID;

// Mandatory shell assets: the offline document and PWA metadata. If any of
// these fail to cache, installation fails and the previous worker stays active.
// Optional shell assets: icons enhance the PWA but are not required to render.
const MANDATORY_SHELL = new Set(['/', '/index.html', '/manifest.json']);
const OPTIONAL_SHELL = new Set(['/icon-192.png', '/icon-180.png']);
const CACHE_URLS = Array.from(MANDATORY_SHELL).concat(Array.from(OPTIONAL_SHELL));

// ─── PHASE 0: install + activate + basic fetch caching ──────────────
self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    // Per-asset results: a missing optional asset must not abort the shell.
    const results = await Promise.allSettled(CACHE_URLS.map((url) => cache.add(url)));
    const failedMandatory = [];
    results.forEach((result, index) => {
      const url = CACHE_URLS[index];
      if (result.status === 'rejected') {
        if (MANDATORY_SHELL.has(url)) failedMandatory.push(url);
        else console.warn('SW optional shell asset failed:', url, result.reason);
      }
    });
    if (failedMandatory.length) {
      // Rejecting waitUntil fails the install; the browser discards this
      // worker and keeps the previously active worker.
      throw new Error('SW install aborted — mandatory shell assets failed: ' + failedMandatory.join(', '));
    }
    // Only a fully verified mandatory shell may activate immediately.
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))
      );
    }).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  // Only handle GET requests
  if (event.request.method !== 'GET') return;
  // Skip cross-origin requests (Cloudinary, Supabase, etc.)
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    caches.match(event.request).then((cached) => {
      // Network-first for navigation requests (so users get fresh HTML when online),
      // fallback to cache when offline
      if (event.request.mode === 'navigate') {
        return fetch(event.request)
          .then((response) => {
            // POST-MIGRATION REPAIR: never cache a non-OK response — a cached
            // 404/error HTML would be replayed across reloads (cache poison).
            if (response && response.ok) {
              const clone = response.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone)).catch(() => {});
            }
            return response;
          })
          .catch(() => cached || caches.match('/'));
      }
      // Cache-first for other assets
      return cached || fetch(event.request).then((response) => {
        // POST-MIGRATION REPAIR: same guard for JS/CSS/assets — a single 404
        // during a deploy window used to be cached cache-first and replayed
        // forever, permanently breaking the affected lazy chunk on a device.
        if (response && response.ok) {
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone)).catch(() => {});
        }
        return response;
      }).catch(() => cached);
    })
  );
});

// ─── PHASE 3: push event handler ────────────────────────────────────
// Receives a push message from the push service (FCM/APNs/etc.) and
// displays a system notification. The push payload is expected to be JSON
// with any of: title, body, icon, badge, image, url, notificationType, tag.
//
// Payload schema (set by Phase 4's Edge Function — not built yet):
//   {
//     title: "John liked your post",
//     body: "🔥 Check out their reaction",
//     icon: "/icon-192.png",                   // optional
//     image: "https://res.cloudinary.com/...", // optional — post thumbnail
//     url: "/?p=<postId>",                     // deep link — tapped notification opens here
//     notificationType: "like",                // for analytics / categorization
//     tag: "post-<postId>"                     // optional — same tag replaces prev notif (no stacking)
//   }
self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (e) {
    // Payload wasn't valid JSON — fall back to text or a generic message
    data = { title: 'NovaSocial', body: event.data ? event.data.text() : 'New notification' };
  }

  const title = data.title || 'NovaSocial';
  const options = {
    body: data.body || '',
    icon: data.icon || '/icon-192.png',          // root-relative path — matches manifest.json registration scope
    badge: data.badge || '/icon-192.png',        // small monochrome badge — same file as fallback
    image: data.image || undefined,              // optional large image (e.g. liked post's thumbnail)
    data: {
      url: data.url || '/',                      // deep-link target — e.g. "/?p=<postId>"
      notificationType: data.notificationType || 'general',
    },
    vibrate: [100, 50, 100],
    tag: data.tag || undefined,                  // same tag replaces prev notif instead of stacking
    renotify: !!data.tag,                        // re-alert the user if replacing a tagged notif
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

// ─── PHASE 3: notificationclick event handler ───────────────────────
// When the user taps a notification, open/focus the app and navigate to
// the deep-link URL stored in notification.data.url.
//
// Behavior:
//   - If the app is already open in a tab → focus it + navigate to targetUrl
//   - If no app tab is open → open a new window/tab at targetUrl
//
// The targetUrl is whatever the push payload included (e.g. "/?p=<postId>").
// The app's existing deep-link handler (processDeepLinks in the HTML) parses
// ?p=, ?u=, ?gc= query params and opens the right screen.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = event.notification.data?.url || '/';

  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      // Prefer an app tab that's already controlled by this service worker
      for (const client of clientList) {
        if (client.url.includes(self.location.origin) && 'focus' in client) {
          client.focus();
          if ('navigate' in client) client.navigate(targetUrl);
          return;
        }
      }
      // Fall back to ANY app tab (even uncontrolled ones)
      for (const client of clientList) {
        if ('focus' in client) {
          client.focus();
          if ('navigate' in client) client.navigate(targetUrl);
          return;
        }
      }
      // No existing tab — open a new one
      if (clients.openWindow) return clients.openWindow(targetUrl);
    })
  );
});
