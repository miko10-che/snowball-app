// 複利の雪だるま — PWA Service Worker（オフライン動作＆自動アップデート対応）
var CACHE_NAME = 'snowball-app-v24';

var PRECACHE_URLS = [
  './',
  './index.html',
  './style.css?v=24',
  './calc.js?v=2',
  './keypad.js?v=2',
  './sound.js?v=20',
  './snow.js?v=19',
  './app.js?v=24',
  './manifest.json',
  './images/icon-192.png',
  './images/icon-512.png',
  './images/apple-touch-icon.png',
  './images/bg_stadium.jpg?v=4',
  './images/bg_stadium.jpg?v=15',
  './images/snowball.png?v=15',
  './images/pillar_start.png?v=15',
  './images/pillar_goal.png?v=15',
  './images/plus_stand.png',
  './images/plus_stand.png?v=15',
  './images/plus_run_sheet.png?v=15',
  './images/plus_windup.png?v=15',
  './images/plus_throw.png?v=15',
  './images/plus_happy_sheet.png?v=13',
  './images/plus_happy_sheet.png?v=15',
  './images/plus_sad_sheet.png?v=13',
  './images/plus_sad_sheet.png?v=15',
  './images/minus_stand.png',
  './images/minus_stand.png?v=15',
  './images/minus_run_sheet.png?v=15',
  './images/minus_scoop.png?v=15',
  './images/minus_scoop_mid.png?v=15',
  './images/minus_scoop_up.png?v=15',
  './images/minus_happy_sheet.png?v=13',
  './images/minus_happy_sheet.png?v=15',
  './images/minus_sad_sheet.png?v=13',
  './images/minus_sad_sheet.png?v=15',
];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then(function (cache) {
        return Promise.all(
          PRECACHE_URLS.map(function (url) {
            return cache.add(url).catch(function () {});
          })
        );
      })
      .then(function () {
        return self.skipWaiting();
      })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches
      .keys()
      .then(function (keys) {
        return Promise.all(
          keys
            .filter(function (k) {
              return k !== CACHE_NAME;
            })
            .map(function (k) {
              return caches.delete(k);
            })
        );
      })
      .then(function () {
        return self.clients.claim();
      })
  );
});

// ネットワーク優先（オンライン時は常に最新版を取得＆キャッシュ更新、オフライン時はキャッシュから即表示）
self.addEventListener('fetch', function (event) {
  if (event.request.method !== 'GET') return;
  event.respondWith(
    fetch(event.request)
      .then(function (response) {
        if (response && response.ok && event.request.url.indexOf(self.location.origin) === 0) {
          var copy = response.clone();
          caches.open(CACHE_NAME).then(function (cache) {
            cache.put(event.request, copy).catch(function () {});
          });
        }
        return response;
      })
      .catch(function () {
        return caches.match(event.request, { ignoreSearch: false }).then(function (hit) {
          if (hit) return hit;
          return caches.match(event.request, { ignoreSearch: true });
        });
      })
  );
});
