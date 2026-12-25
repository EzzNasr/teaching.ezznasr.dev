/* sw.js: the site's service worker (R-PWA-1). Registered by assets/brand.js, on the live host only.

   It does ONE thing: when a page cannot be loaded because there is no internet, it shows /offline.html.
   Pages, scripts, videos and backend calls are never cached or changed here, so a push to the site still reaches
   everyone as before. Keep it that way: a cached page would hide a fix from students.

   Changed offline.html? Raise VERSION, or phones keep the old copy.
   To switch it off for everyone: replace this file with
     self.addEventListener("install", function () { self.skipWaiting(); });
     self.addEventListener("activate", function (e) { e.waitUntil(self.registration.unregister()); });
   Do not just delete it: phones that already have it would keep it for a while. */
"use strict";
var VERSION = 1;
var CACHE = "handasa-offline-" + VERSION;
var OFFLINE = "/offline.html";

self.addEventListener("install", function (event) {
  event.waitUntil(caches.open(CACHE).then(function (cache) {
    return cache.add(new Request(OFFLINE, { cache: "reload" }));
  }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener("activate", function (event) {
  event.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.map(function (key) {
      return key.indexOf("handasa-offline-") === 0 && key !== CACHE ? caches.delete(key) : null;
    }));
  }).then(function () {
    // the browser starts loading the page while this worker wakes up, so slow phones lose no time
    return self.registration.navigationPreload ? self.registration.navigationPreload.enable() : null;
  }).then(function () { return self.clients.claim(); }));
});

self.addEventListener("fetch", function (event) {
  if (event.request.mode !== "navigate" || event.request.method !== "GET") return;
  event.respondWith(Promise.resolve(event.preloadResponse).then(function (preloaded) {
    return preloaded || fetch(event.request);
  }).catch(function (error) {
    return caches.match(OFFLINE).then(function (page) {
      if (page) return page;
      throw error;
    });
  }));
});
