import { parseHsxHtml } from './hsx_parser.js';

const ACTIVE_TTL_MS = 30 * 60 * 1000;
const DELISTED_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MIN_PACE_MS = 650;
const COOLDOWN_MS = 60 * 1000;

let lastRequestAt = 0;
let cooldownUntil = 0;
const inFlight = new Map();

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isDelisted(movie) {
  const status = String(movie?.status || '').toLowerCase();
  const phase = String(movie?.phase || '').toLowerCase();
  return status.includes('delist') || status.includes('inactive') || phase.includes('delist');
}

function cacheKey(symbol) {
  return `hsx_sec_${symbol.toUpperCase()}`;
}

export async function getCachedSecurity(symbol) {
  const key = cacheKey(symbol);
  const stored = await chrome.storage.local.get(key);
  const entry = stored[key];
  if (!entry || !entry.data || !entry.fetchedAt) return null;

  const ttl = isDelisted(entry.data) ? DELISTED_TTL_MS : ACTIVE_TTL_MS;
  if (Date.now() - entry.fetchedAt > ttl) return null;
  return entry.data;
}

export async function setCachedSecurity(data) {
  if (!data?.symbol) return;
  const key = cacheKey(data.symbol);
  await chrome.storage.local.set({
    [key]: { data, fetchedAt: Date.now() }
  });
}

export async function fetchSecurity(symbol, { forceRefresh = false } = {}) {
  const sym = String(symbol || '').trim().toUpperCase();
  if (!sym) return null;

  if (!forceRefresh) {
    const cached = await getCachedSecurity(sym);
    if (cached) return cached;
  }

  if (inFlight.has(sym)) {
    return inFlight.get(sym);
  }

  const req = (async () => {
    const now = Date.now();
    if (now < cooldownUntil) {
      throw new Error(`HSX rate-limit cooldown active (${Math.ceil((cooldownUntil - now) / 1000)}s remaining).`);
    }

    const elapsed = now - lastRequestAt;
    if (elapsed < MIN_PACE_MS) {
      await sleep(MIN_PACE_MS - elapsed + Math.floor(Math.random() * 120));
    }

    lastRequestAt = Date.now();
    const res = await fetch(`https://www.hsx.com/security/view/${encodeURIComponent(sym)}`, {
      credentials: 'include'
    });

    if (res.status === 429 || res.status === 503) {
      cooldownUntil = Date.now() + COOLDOWN_MS;
      throw new Error(`HSX returned HTTP ${res.status}; pausing requests for 60s.`);
    }
    if (!res.ok) {
      throw new Error(`Failed to fetch ${sym}: HTTP ${res.status}`);
    }

    const html = await res.text();
    const parsed = parseHsxHtml(html, sym);
    if (parsed) await setCachedSecurity(parsed);
    return parsed;
  })();

  inFlight.set(sym, req);
  try {
    return await req;
  } finally {
    inFlight.delete(sym);
  }
}
