const SHELL_CACHE = "tloque-shell-v1"
const RUNTIME_CACHE = "tloque-static-v1"
const PRINT_CACHE = "tloque-print-v2"
// AudioResourceCache owns this cache. Service-worker upgrades must preserve it:
// deleting it here silently removes every module the reader explicitly saved.
const AUDIO_CACHE = "tloque-audio-v2"
const SHELL = ["/", "/favicon.png", "/icon-192.png", "/icon-512.png", "/manifest.webmanifest"]

self.addEventListener("install", event => {
  event.waitUntil(caches.open(SHELL_CACHE).then(cache => cache.addAll(SHELL)).then(() => self.skipWaiting()))
})

self.addEventListener("message", event => {
  if (event.data?.type === "PRINT_CAPABILITIES") event.ports[0]?.postMessage({ version: 2 })
})

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    const keep = new Set([SHELL_CACHE, RUNTIME_CACHE, AUDIO_CACHE, PRINT_CACHE])
    // Other apps and explicitly downloaded media can share this origin.
    const owned = /^tloque-(?:shell|static)-v\d+$/
    try {
      const expired = (await caches.keys()).filter(key => owned.test(key) && !keep.has(key))
      await Promise.allSettled(expired.map(key => caches.delete(key)))
    } catch { /* Storage can be temporarily unavailable. */ }
    await self.clients.claim()
  })())
})

// An unavailable cache or a full disk must never turn a valid HTTP response
// into an error. Keep writes alive without delaying the response to the page.
function remember(event, cacheName, key, response) {
  if (!response.ok || response.status === 206) return
  event.waitUntil((async () => {
    try {
      const copy = response.clone()
      const cache = await caches.open(cacheName)
      await cache.put(key, copy)
    } catch { /* Best effort. Existing downloads stay intact. */ }
  })())
}

self.addEventListener("fetch", event => {
  const request = event.request
  if (request.method !== "GET") return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin || /^\/api(?:\/|$)/i.test(url.pathname)) return

  if (request.mode === "navigate") {
    event.respondWith((async () => {
      try {
        const response = await fetch(request)
        remember(event, SHELL_CACHE, "/", response)
        return response
      } catch {
        try { return (await (await caches.open(SHELL_CACHE)).match("/")) || Response.error() }
        catch { return Response.error() }
      }
    })())
    return
  }

  // Fonts loaded through fetch() have an empty destination. Module workers
  // have destination "worker". Both are required for offline print export.
  const printAsset = url.pathname.startsWith("/assets/") && /(?:print\.worker-|SourceSerif4-|DejaVuSans-)/.test(url.pathname)
  if (["script", "style", "font", "image", "worker", "sharedworker"].includes(request.destination) || printAsset) {
    event.respondWith((async () => {
      // These are immutable, public build assets. A font fetched by CSS can
      // differ in its Origin header from the worker's fetch() despite having
      // identical bytes. Vary: Origin must not defeat offline font lookup.
      try {
        const cached = printAsset
          ? await (await caches.open(PRINT_CACHE)).match(url.pathname, { ignoreVary: true })
          : await caches.match(request)
        if (cached) return cached
      } catch { /* Continue with the original request. */ }
      const response = await fetch(request)
      remember(event, printAsset ? PRINT_CACHE : RUNTIME_CACHE, request, response)
      return response
    })())
  }
})
