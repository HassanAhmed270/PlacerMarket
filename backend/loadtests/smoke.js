import http from 'k6/http';
import { check, sleep } from 'k6';
import { resolveTarget } from './guard.js';

export const options = {
  vus: 2,
  duration: '5m',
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
  const browse = http.get(`${data.baseUrl}/api/catalog/main-categories`, {
    tags: { kind: 'browse' },
  });
  check(browse, {
    'browse response is successful': (res) => res.status >= 200 && res.status < 400,
  });

  const search = http.get(`${data.baseUrl}/api/discovery/search?limit=20`, {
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
