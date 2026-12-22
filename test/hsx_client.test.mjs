import test from 'node:test';
import assert from 'node:assert/strict';
import {
  fetchSecurity,
  getCachedSecurity,
  setCachedSecurity
} from '../lib/hsx_client.js';

const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

let store = new Map();
let nowMs = 1_700_000_000_000;
let fetchCalls = [];
let nextFetchResponse = null;

const originalDateNow = Date.now;
const originalFetch = globalThis.fetch;
const originalChrome = globalThis.chrome;
const originalDOMParser = globalThis.DOMParser;

function installMocks() {
  store = new Map();
  fetchCalls = [];
  nextFetchResponse = null;

  Date.now = () => nowMs;
  globalThis.chrome = {
    storage: {
      local: {
        async get(key) {
          return store.has(key) ? { [key]: store.get(key) } : {};
        },
        async set(obj) {
          for (const [k, v] of Object.entries(obj)) {
            store.set(k, v);
          }
        }
      }
    }
  };

  globalThis.DOMParser = class MockDOMParser {
    parseFromString(html) {
      const titleMatch = html.match(/<h1>(.*?)<\/h1>/);
      const priceMatch = html.match(/<p class="value">(.*?)<\/p>/);
      const statusMatch = html.match(/data-status="(.*?)"/);
      return {
        querySelector(sel) {
          if (sel === '#security-info h1') {
            return titleMatch ? { textContent: titleMatch[1] } : null;
          }
          if (sel === '.security_summary p.value') {
            const txt = priceMatch ? priceMatch[1] : '0';
            return {
              textContent: txt,
              cloneNode() {
                return { textContent: txt, querySelectorAll: () => [] };
              }
            };
          }
          return null;
        },
        querySelectorAll(sel) {
          if (sel === 'div.data_column table tr td' && statusMatch) {
            return [{ textContent: 'Status:' }, { textContent: statusMatch[1] }];
          }
          return [];
        }
      };
    }
  };

  globalThis.fetch = async (url, opts) => {
    fetchCalls.push({ url, opts });
    if (typeof nextFetchResponse === 'function') return nextFetchResponse(url, opts);
    return nextFetchResponse;
  };
}

function advanceTime(ms) {
  nowMs += ms;
}

test.beforeEach(() => {
  // Advance past any prior pacing window or 60s cooldown so tests stay isolated and instantaneous
  advanceTime(120_000);
  installMocks();
});

test.after(() => {
  Date.now = originalDateNow;
  globalThis.fetch = originalFetch;
  globalThis.chrome = originalChrome;
  globalThis.DOMParser = originalDOMParser;
});

test('getCachedSecurity and setCachedSecurity apply 30m active TTL and 7d delisted TTL', async () => {
  const activeMovie = { symbol: 'AVNG5', name: 'Avengers', status: 'Active', phase: 'Wrap' };
  const delistedMovie = { symbol: 'CAPA4', name: 'Cap 4', status: 'Delisted', phase: 'Delisted' };

  await setCachedSecurity(activeMovie);
  await setCachedSecurity(delistedMovie);

  assert.deepEqual(await getCachedSecurity('avng5'), activeMovie);
  assert.deepEqual(await getCachedSecurity('capa4'), delistedMovie);

  // After 29m: both valid
  advanceTime(29 * MINUTE_MS);
  assert.deepEqual(await getCachedSecurity('AVNG5'), activeMovie);
  assert.deepEqual(await getCachedSecurity('CAPA4'), delistedMovie);

  // After +2m (31m total): active expires, delisted remains valid
  advanceTime(2 * MINUTE_MS);
  assert.equal(await getCachedSecurity('AVNG5'), null);
  assert.deepEqual(await getCachedSecurity('CAPA4'), delistedMovie);

  // After 7d total: delisted expires
  advanceTime(7 * DAY_MS);
  assert.equal(await getCachedSecurity('CAPA4'), null);
});

test('getCachedSecurity ignores missing or malformed entries and setCachedSecurity ignores symbol-less data', async () => {
  await setCachedSecurity(null);
  await setCachedSecurity({ name: 'No Symbol' });
  assert.equal(store.size, 0);

  store.set('hsx_sec_BAD1', { data: null, fetchedAt: nowMs });
  store.set('hsx_sec_BAD2', { data: { symbol: 'BAD2' } });
  assert.equal(await getCachedSecurity('BAD1'), null);
  assert.equal(await getCachedSecurity('BAD2'), null);
});

test('fetchSecurity returns cached data unless forceRefresh is true, and caches freshly fetched HTML', async () => {
  assert.equal(await fetchSecurity('   '), null);
  assert.equal(fetchCalls.length, 0);

  nextFetchResponse = {
    ok: true,
    status: 200,
    async text() {
      return '<div data-status="Active"><h1>Dune 3</h1><p class="value">H$230.79</p></div>';
    }
  };

  const first = await fetchSecurity('dune3');
  assert.equal(first.symbol, 'DUNE3');
  assert.equal(first.name, 'Dune 3');
  assert.equal(first.priceCents, 23079);
  assert.equal(fetchCalls.length, 1);
  assert.equal(fetchCalls[0].url, 'https://www.hsx.com/security/view/DUNE3');
  assert.equal(fetchCalls[0].opts.credentials, 'include');

  // Second call hits cache without fetching
  const cached = await fetchSecurity('DUNE3');
  assert.deepEqual(cached, first);
  assert.equal(fetchCalls.length, 1);

  // forceRefresh bypasses cache
  advanceTime(1000);
  const refreshed = await fetchSecurity('DUNE3', { forceRefresh: true });
  assert.equal(refreshed.symbol, 'DUNE3');
  assert.equal(fetchCalls.length, 2);
});

test('fetchSecurity enforces 60s cooldown on HTTP 429/503 and throws without cooldown on other errors', async () => {
  nextFetchResponse = { ok: false, status: 404, async text() { return ''; } };
  await assert.rejects(() => fetchSecurity('MISS1'), /Failed to fetch MISS1: HTTP 404/);

  // Non-rate-limit error should NOT activate cooldown
  advanceTime(1000);
  nextFetchResponse = { ok: false, status: 429, async text() { return ''; } };
  await assert.rejects(() => fetchSecurity('RATE1'), /HTTP 429; pausing requests for 60s/);
  const callsAfter429 = fetchCalls.length;

  // Immediate follow-up fails fast during cooldown without hitting fetch
  await assert.rejects(() => fetchSecurity('RATE2'), /cooldown active/);
  assert.equal(fetchCalls.length, callsAfter429);

  // After 61s, requests resume
  advanceTime(61_000);
  nextFetchResponse = {
    ok: true,
    status: 200,
    async text() {
      return '<div data-status="Active"><h1>Recovered</h1><p class="value">H$10.00</p></div>';
    }
  };
  const recovered = await fetchSecurity('RATE2');
  assert.equal(recovered.name, 'Recovered');
  assert.equal(fetchCalls.length, callsAfter429 + 1);
});

test('fetchSecurity deduplicates overlapping in-flight requests and cleans up after settlement', async () => {
  let resolveFetch;
  nextFetchResponse = () => new Promise((resolve) => {
    resolveFetch = resolve;
  });

  const p1 = fetchSecurity('avng5');
  const p2 = fetchSecurity('AVNG5');

  // Allow microtasks up to fetch() to run
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(fetchCalls.length, 1);

  resolveFetch({
    ok: true,
    status: 200,
    async text() {
      return '<div data-status="Active"><h1>Avengers: Doomsday</h1><p class="value">H$250.00</p></div>';
    }
  });

  const [r1, r2] = await Promise.all([p1, p2]);
  assert.deepEqual(r1, r2);
  assert.equal(r1.name, 'Avengers: Doomsday');
  assert.equal(fetchCalls.length, 1);

  // After settlement, a forceRefresh triggers a fresh fetch rather than reusing the old promise
  advanceTime(1000);
  nextFetchResponse = {
    ok: true,
    status: 200,
    async text() {
      return '<div data-status="Active"><h1>Avengers: Doomsday</h1><p class="value">H$240.00</p></div>';
    }
  };
  const refreshed = await fetchSecurity('AVNG5', { forceRefresh: true });
  assert.equal(refreshed.priceCents, 24000);
  assert.equal(fetchCalls.length, 2);
});
