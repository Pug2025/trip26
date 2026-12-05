/* Keeps the grandparents' page on the device so it opens with no internet, showing the last copy it saw.
   Scoped to gp/ only. Its stores are named gp-*, and on activate it deletes only gp-* stores that are not its own,
   so it can never touch the family page's stores (trip-v1, trip-lib-*) on a device that has both.

   The lock screen ("./") and the sealed page (trip.enc): the network is asked first; if no answer has come in
   3 seconds and a stored copy exists, the stored copy is used, and the network answer refreshes the store for next
   time. Requests to other sites (the weather) go straight through. Nothing is ever sent anywhere but a GET. */
var VERSION = "fb6b8170a2";
var CACHE = "gp-v1";
var WAIT_MS = 3000;
var FILES = ["./", "trip.enc", "icon.png"];

function keyOf(u) { var url = new URL(u, self.location.href); return url.origin + url.pathname; }

self.addEventListener("install", function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) {
    return Promise.all(FILES.map(function (p) {
      return fetch(new Request(p, { cache: "reload" })).then(function (res) {
        if (res && res.ok && res.status === 200) return c.put(keyOf(p), res);
      }).catch(function () {});
    }));
  }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener("activate", function (e) {
  e.waitUntil(caches.keys().then(function (names) {
    return Promise.all(names.map(function (n) { if (n.indexOf("gp-") === 0 && n !== CACHE) return caches.delete(n); }));
  }).catch(function () {}).then(function () { return self.clients.claim(); }));
});

function quickNetwork(e, req, key) {
  var saved = caches.open(CACHE).then(function (c) { return c.match(key); }).catch(function () { return null; });
  var kept = null;
  var net = fetch(req).then(function (res) {
    if (res && res.ok && res.status === 200) { var copy = res.clone(); kept = caches.open(CACHE).then(function (c) { return c.put(key, copy); }).catch(function () {}); }
    return res;
  });
  e.waitUntil(net.then(function () { return kept; }, function () {}));
  return new Promise(function (answer) {
    var done = false;
    function give(r) { if (!done) { done = true; answer(r); } }
    var timer = setTimeout(function () { saved.then(function (hit) { if (hit) give(hit); }); }, WAIT_MS);
    net.then(function (res) {
      clearTimeout(timer);
      if (res && res.ok) { give(res); return; }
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
  e.respondWith(quickNetwork(e, req, url.origin + url.pathname));
});
