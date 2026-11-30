import http from 'k6/http';
import { check, sleep } from 'k6';
import { resolveTarget } from './guard.js';

export const options = {
  stages: [
    { duration: '1m', target: 5 },
    { duration: '5m', target: 15 },
    { duration: '1m', target: 0 },
  ],
  thresholds: {
    http_req_failed: ['rate<0.01'],
    'http_req_duration{kind:browse}': ['p(95)<500'],
    'http_req_duration{kind:search}': ['p(95)<300'],
  },
};

export function setup() {
  return { baseUrl: resolveTarget(__ENV) };
}

export default function (data) {
  const filter = http.get(`${data.baseUrl}/api/discovery/filter`, {
    tags: { kind: 'browse' },
  });
  check(filter, {
    'browse cache header is present': (res) => Boolean(res.headers['Cache-Control']),
  });

  const search = http.get(`${data.baseUrl}/api/discovery/search?limit=20&q=fashion`, {
    tags: { kind: 'search' },
  });
  check(search, {
    'search response is successful': (res) => res.status >= 200 && res.status < 400,
  });

  try {
    const body = search.json();
    const listing = body?.items?.[0] || body?.listings?.[0];
    const id = listing?.id || listing?.listingId || listing?.canonicalKey;
    if (id) {
      http.get(`${data.baseUrl}/api/discovery/listings/${encodeURIComponent(id)}`, {
        tags: { kind: 'browse' },
      });
    }
  } catch {}
  sleep(1);
}
