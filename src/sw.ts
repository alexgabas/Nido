import { CacheableResponsePlugin } from 'workbox-cacheable-response';
import { ExpirationPlugin } from 'workbox-expiration';
import {
  cleanupOutdatedCaches,
  createHandlerBoundToURL,
  precacheAndRoute,
} from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { CacheFirst } from 'workbox-strategies';

declare const self: {
  __WB_MANIFEST: Array<{ url: string; revision: string | null }>;
  skipWaiting: () => Promise<void>;
  clients: {
    claim: () => Promise<void>;
  };
  addEventListener: (type: string, listener: (event: any) => void) => void;
};

const SHARE_TARGET_CACHE_NAME = 'nido-share-target-v1';
const SHARE_TARGET_PAYLOAD_KEY = '/_shared_payload';

cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);

self.addEventListener('message', (event) => {
  if (event?.data && event.data.type === 'SKIP_WAITING') {
    void self.skipWaiting();
  }
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

// Recibe archivos CSV o listas compartidas desde otras apps mediante Web Share Target
self.addEventListener('fetch', (event) => {
  const req = event?.request as Request | undefined;
  if (!req || req.method !== 'POST') return;
  let url: URL;
  try {
    url = new URL(req.url);
  } catch {
    return;
  }
  if (url.pathname !== '/share-target') return;

  event.respondWith(
    (async () => {
      try {
        const formData = await req.formData();
        const fileEntry = formData.get('csv_file');
        const title = String(formData.get('title') ?? '').trim();
        const text = String(formData.get('text') ?? '').trim();
        const sharedUrl = String(formData.get('url') ?? '').trim();

        const cache = await caches.open(SHARE_TARGET_CACHE_NAME);

        if (
          fileEntry &&
          typeof fileEntry === 'object' &&
          'text' in fileEntry &&
          typeof (fileEntry as File).text === 'function' &&
          (fileEntry as File).size > 0 &&
          (fileEntry as File).size <= 10 * 1024 * 1024
        ) {
          const fileObj = fileEntry as File;
          const csvText = await fileObj.text();
          if (csvText.trim().length > 0) {
            await cache.put(
              SHARE_TARGET_PAYLOAD_KEY,
              new Response(
                JSON.stringify({
                  kind: 'csv',
                  fileName: fileObj.name || 'extracto.csv',
                  csvText,
                  createdAt: Date.now(),
                }),
                { headers: { 'Content-Type': 'application/json' } }
              )
            );
            return Response.redirect('/?share_target=csv', 303);
          }
        }

        const parts = [title, text, sharedUrl].filter(Boolean);
        const dedupedParts = parts.filter((part, idx) => {
          if (idx === 0) return true;
          return !parts.slice(0, idx).some((prev) => prev.includes(part));
        });
        const combinedText = dedupedParts.join('\n').trim();
        if (combinedText.length > 0) {
          await cache.put(
            SHARE_TARGET_PAYLOAD_KEY,
            new Response(
              JSON.stringify({
                kind: 'text',
                text: combinedText,
                createdAt: Date.now(),
              }),
              { headers: { 'Content-Type': 'application/json' } }
            )
          );
          return Response.redirect('/?share_target=text', 303);
        }
      } catch {
        // Fallback redirect below
      }
      return Response.redirect('/', 303);
    })()
  );
});

if (import.meta.env.PROD) {
  registerRoute(
    new NavigationRoute(createHandlerBoundToURL('index.html'), {
      denylist: [/^\/assets\//, /^\/data\//, /^\/share-target$/],
    })
  );
}

registerRoute(
  /\/assets\/(pdfExport|html2canvas|purify\.es|index\.es)-.*\.js(\?.*)?$/i,
  new CacheFirst({
    cacheName: 'nido-pdf-module-v1',
    matchOptions: { ignoreSearch: true },
    plugins: [
      new ExpirationPlugin({ maxEntries: 10, maxAgeSeconds: 60 * 60 * 24 * 90 }),
      new CacheableResponsePlugin({ statuses: [200] }),
    ],
  })
);

registerRoute(
  /\/data\/mercadona-catalog.*\.json$/i,
  new CacheFirst({
    cacheName: 'nido-mercadona-catalog-v1',
    plugins: [
      new ExpirationPlugin({ maxEntries: 3, maxAgeSeconds: 60 * 60 * 24 * 90 }),
      new CacheableResponsePlugin({ statuses: [200] }),
    ],
  })
);

registerRoute(
  /^https:\/\/fonts\.googleapis\.com\/.*/i,
  new CacheFirst({
    cacheName: 'google-fonts-cache',
    plugins: [
      new ExpirationPlugin({ maxEntries: 10, maxAgeSeconds: 60 * 60 * 24 * 365 }),
      new CacheableResponsePlugin({ statuses: [0, 200] }),
    ],
  })
);

registerRoute(
  /^https:\/\/fonts\.gstatic\.com\/.*/i,
  new CacheFirst({
    cacheName: 'gstatic-fonts-cache',
    plugins: [
      new ExpirationPlugin({ maxEntries: 10, maxAgeSeconds: 60 * 60 * 24 * 365 }),
      new CacheableResponsePlugin({ statuses: [0, 200] }),
    ],
  })
);
