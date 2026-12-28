// ABOUTME: Caches the app shell for offline support and handles fetch strategies by request type.
// ABOUTME: Keeps UI assets fresh while preserving offline fallback for same-origin requests.
const CACHE_NAME = 'workout-shell-v10'
const APP_SHELL = [
  '/',
  '/manifest.webmanifest',
  '/icons/icon.svg',
  '/icons/lift-180.png',
  '/icons/lift-192.png',
  '/icons/lift-512.png',
]
const NAVIGATION_TIMEOUT_MS = 3000

self.addEventListener('install', (event) => {
  event.waitUntil(installShell().then(() => self.skipWaiting()))
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') {
    void self.skipWaiting()
  }
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') {
    return
  }

  if (request.mode === 'navigate') {
    event.respondWith(handleNavigation(event))
    return
  }

  const url = new URL(request.url)
  if (url.origin !== self.location.origin) {
    return
  }

  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(cacheFirst(request))
    return
  }

  if (
    request.destination === 'script' ||
    request.destination === 'style' ||
    request.destination === 'worker'
  ) {
    event.respondWith(networkFirst(request))
    return
  }

  event.respondWith(cacheFirst(request))
})

async function installShell() {
  const cache = await caches.open(CACHE_NAME)
  await cache.addAll(APP_SHELL)
  const response = await fetch('/index.html')
  if (!response.ok) {
    throw new Error('App shell is unavailable.')
  }
  await storeShell(response)
}

// The page is stored only after the hashed scripts and styles it names are cached,
// so the cached page can always start without a connection.
async function storeShell(response) {
  const cache = await caches.open(CACHE_NAME)
  const html = await response.clone().text()
  const assets = Array.from(html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g), (match) => match[1])
  await Promise.all(
    assets.map(async (asset) => {
      if (!(await cache.match(asset))) {
        await cache.add(asset)
      }
    }),
  )
  await cache.put('/index.html', response)
}

async function handleNavigation(event) {
  const network = fetch(event.request)
  event.waitUntil(
    network
      .then((response) => (response.ok ? storeShell(response.clone()) : undefined))
      .catch(() => undefined),
  )

  const cachedResponse = await caches.match('/index.html')
  if (!cachedResponse) {
    return network.catch(() => Response.error())
  }

  let timer
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => resolve(cachedResponse), NAVIGATION_TIMEOUT_MS)
  })
  return Promise.race([network.catch(() => cachedResponse), timeout]).finally(() =>
    clearTimeout(timer),
  )
}

async function cacheFirst(request) {
  const cachedResponse = await caches.match(request)
  if (cachedResponse) {
    return cachedResponse
  }

  const networkResponse = await fetch(request)
  if (networkResponse.ok) {
    const cache = await caches.open(CACHE_NAME)
    await cache.put(request, networkResponse.clone())
  }
  return networkResponse
}

async function networkFirst(request) {
  try {
    const networkResponse = await fetch(request)
    const cache = await caches.open(CACHE_NAME)
    if (networkResponse.ok) {
      await cache.put(request, networkResponse.clone())
    }
    return networkResponse
  } catch {
    const cachedResponse = await caches.match(request)
    return cachedResponse || Response.error()
  }
}
