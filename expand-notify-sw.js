// Retire only the old expansion reminder worker, including on devices with a cached page.
self.addEventListener("install", event => event.waitUntil(self.skipWaiting()));
self.addEventListener("activate", event => event.waitUntil(self.registration.unregister()));
