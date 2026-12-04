// Service worker: makes DanskKlar installable and usable offline.
// Strategy: network first for the app's own files (so updates show up as soon
// as you are online), falling back to the cached copy when offline.
// Google Fonts are cached on first use.
const VERSION = "v172";
const APP_CACHE = `danskklar-app-${VERSION}`;

const APP_FILES = [
  "./",
  "index.html",
  "styles.css",
  "fonts/nunito-latin.woff2",
  "fonts/nunito-latin-ext.woff2",
  "manifest.webmanifest",
  "js/data.js",
  "js/data-2020.js",
  "js/data-pd2-extra.js",
  "js/data-2019.js",
  "js/data-2012.js",
  "js/data-2013.js",
  "js/data-2014.js",
  "js/data-2016.js",
  "js/data-2018.js",
  "js/data-2013nd.js",
  "js/data-2014nd.js",
  "js/data-2016m.js",
  "js/data-2017m.js",
  "js/data-2012nd.js",
  "js/data-2015m.js",
  "js/data-2018m.js",
  "js/data-2023m.js",
  "js/data-2024m.js",
  "js/data-2022m.js",
  "js/data-2022n.js",
  "js/data-2021m.js",
  "js/data-2021n.js",
  "js/data-2020n.js",
  "js/data-writing-extra.js",
  "js/data-pd1.js",
  "js/data-pd3.js",
  "js/data-pd3-modul.js",
  "js/data-pd3-2018m.js",
  "js/data-pd3-2018n.js",
  "js/data-pd3-2019m.js",
  "js/data-pd3-2019n.js",
  "js/data-pd3-2020m.js",
  "js/data-pd3-2020n.js",
  "js/data-pd3-2021m.js",
  "js/data-pd3-2021n.js",
  "js/data-pd3-2022m.js",
  "js/data-pd3-2022n.js",
  "js/data-pd3-2023m.js",
  "js/data-pd3-2023n.js",
  "js/data-pd3-2024.js",
  "js/data-pd3-oral.js",
  "js/data-pd3-2024b.js",
  "js/exams.js",
  "js/sets.js",
  "js/sets-pd3.js",
  "js/listen-pd2.js",
  "js/listen-reading-pd2.js",
  "js/games.js",
  "js/smaaord.js",
  "js/templates.js",
  "js/tpl-guide.js",
  "js/saetninger.js",
  "js/oral-samples-pd2.js",
  "js/oral-samples-pd2-en.js",
  "js/oral-recalled-pd2.js",
  "js/laesetraener.js",
  "js/model-translations.js",
  "js/task-translations.js",
  "js/reading-translations.js",
  "js/why.js",
  "js/why-pd3.js",
  "js/grammar.js",
  "js/glossary.js",
  "js/wordlists.js",
  "js/i18n-en.js",
  "js/i18n-es.js",
  "js/i18n-uk.js",
  "js/i18n-pl.js",
  "js/i18n-ro.js",
  "js/i18n-tr.js",
  "js/fvu.js",
  "js/pd3-guide.js",
  "js/cloud-config.js",
  "js/app.js",
  "js/ui-i18n.js",
  "js/translate.js",
  "icons/icon-192.png",
  "icons/icon-512.png",
  "icons/icon-maskable-512.png",
  "icons/apple-touch-icon.png",
  "icons/favicon-32.png",
  "images/pd2-2012/teknologi-1.jpg",
  "images/pd2-2012/teknologi-2.jpg",
  "images/pd2-2012/rygning-1.jpg",
  "images/pd2-2012/rygning-2.jpg",
  "images/pd2-2012/frivilligt-1.jpg",
  "images/pd2-2012/frivilligt-2.jpg",
  "images/pd2-2013/soeskende-1.jpg",
  "images/pd2-2013/soeskende-2.jpg",
  "images/pd2-2013/by-land-1.jpg",
  "images/pd2-2013/by-land-2.jpg",
  "images/pd2-2013/hjaelpsomhed-1.jpg",
  "images/pd2-2013/hjaelpsomhed-2.jpg",
  "images/pd2-2014/fester-1.jpg",
  "images/pd2-2014/fester-2.jpg",
  "images/pd2-2014/paa-tur-1.jpg",
  "images/pd2-2014/paa-tur-2.jpg",
  "images/pd2-2014/flytte-1.jpg",
  "images/pd2-2014/flytte-2.jpg",
  "images/pd2-2013-nd/aktive-aeldre-1.jpg",
  "images/pd2-2013-nd/aktive-aeldre-2.jpg",
  "images/pd2-2013-nd/gaver-1.jpg",
  "images/pd2-2013-nd/gaver-2.jpg",
  "images/pd2-2013-nd/penge-1.jpg",
  "images/pd2-2013-nd/penge-2.jpg",
  "images/pd2-2014-nd/at-vaere-sammen-med-andre-1.jpg",
  "images/pd2-2014-nd/at-vaere-sammen-med-andre-2.jpg",
  "images/pd2-2014-nd/fritidsinteresser-1.jpg",
  "images/pd2-2014-nd/fritidsinteresser-2.jpg",
  "images/pd2-2014-nd/dyr-1.jpg",
  "images/pd2-2014-nd/dyr-2.jpg",
  "images/pd2-2012-nd/mobiltelefoner-1.jpg",
  "images/pd2-2012-nd/mobiltelefoner-2.jpg",
  "images/pd2-2012-nd/transport-1.jpg",
  "images/pd2-2012-nd/transport-2.jpg",
  "images/pd2-2012-nd/venner-1.jpg",
  "images/pd2-2012-nd/venner-2.jpg",
  "images/pd2-2015-m/at-faa-danske-venner-1.jpg",
  "images/pd2-2015-m/at-faa-danske-venner-2.jpg",
  "images/pd2-2015-m/morgen-1.jpg",
  "images/pd2-2015-m/morgen-2.jpg",
  "images/pd2-2015-m/sund-eller-usund-mad-1.jpg",
  "images/pd2-2015-m/sund-eller-usund-mad-2.jpg",
  "images/pd2-2024-m/at-laere-noget-nyt-1.jpg",
  "images/pd2-2024-m/at-laere-noget-nyt-2.jpg",
  "images/pd2-2024-m/at-holde-fest-1.jpg",
  "images/pd2-2024-m/at-holde-fest-2.jpg",
  "images/pd2-2024-m/store-og-smaa-byer-1.jpg",
  "images/pd2-2024-m/store-og-smaa-byer-2.jpg",
  "images/pd2-2023-m/boernepasning-1.jpg",
  "images/pd2-2023-m/boernepasning-2.jpg",
  "images/pd2-2023-m/sommerferie-1.jpg",
  "images/pd2-2023-m/sommerferie-2.jpg",
  "images/pd2-2023-m/transport-1.jpg",
  "images/pd2-2023-m/transport-2.jpg",
  "images/pd2-2022-m/at-laere-dansk-1.jpg",
  "images/pd2-2022-m/at-laere-dansk-2.jpg",
  "images/pd2-2022-m/et-godt-liv-som-aeldre-1.jpg",
  "images/pd2-2022-m/et-godt-liv-som-aeldre-2.jpg",
  "images/pd2-2022-m/sund-eller-usund-livsstil-1.jpg",
  "images/pd2-2022-m/sund-eller-usund-livsstil-2.jpg",
  "images/pd2-2022-n/boern-og-foraeldre-1.jpg",
  "images/pd2-2022-n/boern-og-foraeldre-2.jpg",
  "images/pd2-2022-n/danske-venner-1.jpg",
  "images/pd2-2022-n/danske-venner-2.jpg",
  "images/pd2-2022-n/nyt-eller-brugt-1.jpg",
  "images/pd2-2022-n/nyt-eller-brugt-2.jpg",
  "images/pd2-2021-n/et-godt-sted-at-bo-1.jpg",
  "images/pd2-2021-n/et-godt-sted-at-bo-2.jpg",
  "images/pd2-2021-n/fester-1.jpg",
  "images/pd2-2021-n/fester-2.jpg",
  "images/pd2-2021-n/travlt-paa-arbejde-1.jpg",
  "images/pd2-2021-n/travlt-paa-arbejde-2.jpg",
  "images/pd2-2020/gaester-1.jpg",
  "images/pd2-2020/gaester-2.jpg",
  "images/pd2-2020/godt-job-1.jpg",
  "images/pd2-2020/godt-job-2.jpg",
  "images/pd2-2020/spare-penge-1.jpg",
  "images/pd2-2020/spare-penge-2.jpg",
  "images/pd2-2020-n/brug-af-mobiltelefoner-1.jpg",
  "images/pd2-2020-n/brug-af-mobiltelefoner-2.jpg",
  "images/pd2-2020-n/naboer-1.jpg",
  "images/pd2-2020-n/naboer-2.jpg",
  "images/pd2-2020-n/weekend-1.jpg",
  "images/pd2-2020-n/weekend-2.jpg"
];

self.addEventListener("install", event => {
  event.waitUntil(caches.open(APP_CACHE).then(c => c.addAll(APP_FILES)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => (k.startsWith("danskklar-app-") && k !== APP_CACHE) || k === "danskklar-fonts").map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", event => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  if (url.origin !== self.location.origin) return;

  event.respondWith((async () => {
    const cache = await caches.open(APP_CACHE);
    try {
      const res = await fetch(req);
      if (res.ok) cache.put(req, res.clone());
      return res;
    } catch (e) {
      const hit = await cache.match(req, { ignoreSearch: true });
      if (hit) return hit;
      // Offline page navigation: the app is a single page, so serve it.
      if (req.mode === "navigate") return (await cache.match("index.html")) || (await cache.match("./"));
      throw e;
    }
  })());
});
