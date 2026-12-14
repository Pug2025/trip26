/* Keeps the page on the phone so it opens with no signal, and quickly on a weak one.
   Only this site's own files are handled; requests to other sites go straight through.

   Two stores on the phone:
   - CACHE ("trip-v1") holds the lock screen and the scrambled page. The network is asked first, but if no
     answer has come in 3 seconds and a stored copy exists, the stored copy is used. The network request
     carries on in the background and refreshes the store for next time. The name never changes, so a
     phone keeps its stored page across updates of this file.
   - LIB holds library files (under v/) and data bundles (the .enc files other than the page itself).
     These only change when their name in the build changes, so they are served from the store first.
     The build writes the list of library files and a version into this file; a new version starts a
     new LIB store and the old one is deleted.
   The offline map (arenal.pmtiles.enc) is never stored here: the page keeps it itself, and a second copy
   would waste the phone's space. */
var CACHE = "trip-v1";
var VERSION = "12a03b9ade";
var LIB = "trip-lib-" + VERSION;
/* The build puts a JSON list in place of the token in this string. If this file is opened unbuilt the
   string is not valid JSON and the list stays empty. */
var PRE = [];
try { PRE = JSON.parse('["v/FONTS-LICENCE.txt","v/atkinson-next-400.woff2","v/atkinson-next-600.woff2","v/atkinson-next-700.woff2","v/commit-mono-400.woff2","v/familjen-grotesk-600.woff2","v/familjen-grotesk-700.woff2","v/leaflet.css","v/leaflet.js","v/lock.webp","v/pmtiles.js","v/protomaps-leaflet.js","v/qrcode.js","art.json.enc?v=d7ceab4952bfb6cc","sounds.json.enc?v=a8d4c6ba46f2a4a7","speech.json.enc?v=1db9650c4ead3bf9","wild.json.enc?v=71dc46ff341fc791"]'); if (!Array.isArray(PRE)) PRE = []; } catch (err) { PRE = []; }
var WAIT_MS = 3000;

/* A stored file is known by its address without "#", and with its "?v=" mark when it has one, so a bundle whose
   mark changed is a different file. */
function keyOf(u) { var url = new URL(u, self.location.href); return url.origin + url.pathname + (/^\?v=[\w-]+$/.test(url.search) ? url.search : ""); }
function scopePath(url) { var base = self.registration ? self.registration.scope : self.location.href.replace(/[^\/]*$/, "");
  var full = url.origin + url.pathname; return full.indexOf(base) === 0 ? full.slice(base.length) : url.pathname.replace(/^\//, ""); }

self.addEventListener("install", function (e) {
  /* Store every library file and data bundle now. If one fails to arrive (weak signal) the install fails as a
     whole: the worker already on the phone stays in charge with its complete store, and the browser tries this
     install again on a later visit. A half-filled new store must never replace a full old one mid-trip. */
  e.waitUntil(caches.open(LIB).then(function (c) {
    return Promise.all(PRE.map(function (p) {
      return c.match(keyOf(p)).then(function (hit) {
        if (hit) return;
        return fetch(new Request(p, { cache: "reload" })).then(function (res) {
          if (!(res && res.ok && res.status === 200)) throw new Error("precache " + p);
          return c.put(keyOf(p), res);
        });
      });
    }));
  }).then(function () {
    /* The lock screen and the scrambled page too, so one visit on Wi-Fi is enough to open with no signal. */
    /* They wait in the new library store under a "stage:" name and move to the page store only when this worker
       takes over, so a failed install never leaves half of a new page beside the old one. */
    return caches.open(LIB).then(function (c) {
      return Promise.all(["./", "trip.enc"].map(function (p) {
        return fetch(new Request(p, { cache: "reload" })).then(function (res) {
          if (!(res && res.ok && res.status === 200)) throw new Error("precache " + p);
          return c.put(keyOf(p) + "#stage", res);
        });
      }));
    });
  }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener("activate", function (e) {
  var move = caches.open(LIB).then(function (lib) {
    return caches.open(CACHE).then(function (page) {
      return Promise.all(["./", "trip.enc"].map(function (p) {
        var k = keyOf(p);
        return lib.match(k + "#stage").then(function (res) {
          if (!res) return;
          /* never replace a page copy that the network has refreshed since this install fetched its own */
          return page.match(k).then(function (have) {
            if (have && p === "trip.enc") return lib.delete(k + "#stage");
            return page.put(k, res).then(function () { return lib.delete(k + "#stage"); });
          });
        });
      }));
    });
  }).catch(function () {});
  e.waitUntil(move.then(function () { return caches.keys(); }).then(function (names) {
    return Promise.all(names.map(function (n) {
      if (n.indexOf("trip-lib-") === 0 && n !== LIB) return caches.delete(n);
    }));
  }).catch(function () {}).then(function () { return self.clients.claim(); }));
});

/* Any stored copy of the same file, whatever its "?v=" mark and whichever store it is in. */
function older(key) {
  var bare = key.split("?")[0];
  return caches.keys().then(function (names) {
    return names.reduce(function (p, n) {
      return p.then(function (found) {
        if (found) return found;
        return caches.open(n).then(function (c) { return c.keys().then(function (ks) {
          for (var i = 0; i < ks.length; i++) if (ks[i].url.split("?")[0] === bare) return c.match(ks[i]);
          return null;
        }); });
      });
    }, Promise.resolve(null));
  }).catch(function () { return null; });
}

/* Library files and bundles: the stored copy if there is one, otherwise fetch it and store it. */
function storeFirst(e, req, key) {
  return caches.open(LIB).then(function (c) {
    return c.match(key).then(function (hit) {
      if (hit) return hit;
      return fetch(req).then(function (res) {
        if (res && res.ok && res.status === 200) { var copy = res.clone(); var put = c.put(key, copy).catch(function () {}); try { e.waitUntil(put); } catch (err) {} }
        return res;
      }, function (err) {
        /* No signal and no copy under this exact mark: an older copy of the same file beats nothing. */
        return older(key).then(function (old) { if (old) return old; throw err; });
      });
    });
  });
}

/* The page and the lock screen: the network if it answers within 3 seconds, else the stored copy. */
function quickNetwork(e, req, key) {
  var saved = caches.open(CACHE).then(function (c) { return c.match(key); }).catch(function () { return null; });
  var kept = null;
  /* Ask the site "has this changed?" when a copy is already stored (the stored copy's ETag goes with the request).
     An unchanged file then costs a few hundred bytes of data instead of the whole page, which matters on roaming. */
  var net = saved.then(function (hit) {
    var tag = hit && hit.headers && hit.headers.get("ETag");
    if (!tag) return fetch(req);
    return fetch(new Request(req.url, { headers: { "If-None-Match": tag }, cache: "no-store", credentials: "same-origin" }))
      .then(function (res) { return res && res.status === 304 ? hit.clone() : res; }, function () { return fetch(req); });
  }).then(function (res) {
    if (res && res.ok && !res.headers.get("X-From-Store")) {
      var copy = res.clone();
      kept = caches.open(CACHE).then(function (c) { return c.put(key, copy); }).catch(function () {});
    }
    return res;
  });
  /* Keep the worker alive until the fresh copy is stored, even after a stored copy has been answered. */
  e.waitUntil(net.then(function () { return kept; }, function () {}));
  return new Promise(function (answer) {
    var done = false;
    function give(r) { if (!done) { done = true; answer(r); } }
    var timer = setTimeout(function () { saved.then(function (hit) { if (hit) give(hit); }); }, WAIT_MS);
    net.then(function (res) {
      clearTimeout(timer);
      if (res && res.ok) { give(res); return; }
      /* A server error: the stored copy is better than an error page. */
      saved.then(function (hit) { give(hit && res.status >= 500 ? hit : res); });
    }, function () {
      clearTimeout(timer);
      saved.then(function (hit) { give(hit || Response.error()); });
    });
  });
}

self.addEventListener("fetch", function (e) {
  var req = e.request;
  if (req.method !== "GET") return;
  var url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  var path = scopePath(url), name = path.split("/").pop();
  if (name === "arenal.pmtiles.enc") return;
  var key = url.origin + url.pathname;
  if (path.indexOf("v/") === 0 || (/\.enc$/.test(name) && name !== "trip.enc")) { e.respondWith(storeFirst(e, req, keyOf(req.url))); return; }
  e.respondWith(quickNetwork(e, req, key));
});

/* Notifications. The other phone (or the Mac) encrypts a small JSON message for this phone:
   {t: title, b: body, k: kind, at}. iOS requires every push to show a notification, so if the message
   cannot be read a plain one is shown instead. Repeats of one kind replace each other (the tag). */
self.addEventListener("push", function (e) {
  var d = null;
  try { d = e.data ? e.data.json() : null; } catch (err) { d = null; }
  if (!d || typeof d !== "object") d = {};
  var title = typeof d.t === "string" && d.t ? d.t.slice(0, 80) : "Trip page";
  var body = typeof d.b === "string" && d.b ? d.b.slice(0, 300) : "Something changed on the trip page. Open it to see.";
  var kind = typeof d.k === "string" && d.k ? d.k.replace(/[^\w-]/g, "").slice(0, 20) : "other";
  var icon = new URL("icon.png", self.registration.scope).href;
  e.waitUntil(self.registration.showNotification(title, { body: body, tag: "trip-" + kind, icon: icon, badge: icon, data: { at: d.at || "" } })
    .catch(function () { return self.registration.showNotification("Trip page", { body: "Something changed on the trip page. Open it to see." }); })
    .then(function () {
      if (!self.navigator || typeof self.navigator.setAppBadge !== "function") return;
      return self.registration.getNotifications().then(function (list) { return self.navigator.setAppBadge(list.length || 1); }).catch(function () {});
    }));
});

self.addEventListener("notificationclick", function (e) {
  e.notification.close();
  var start = self.registration.scope;
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (list) {
    for (var i = 0; i < list.length; i++) if (list[i].url.indexOf(start) === 0 && "focus" in list[i]) return list[i].focus();
    if (self.clients.openWindow) return self.clients.openWindow(start);
  }).catch(function () {}));
});
