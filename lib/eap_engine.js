export const MAX_TAG_SIZE = 5;
export const MIN_DIVISOR  = 3;
export const MAX_TAG_GROSS_CENTS = 25000; // H$250.00

const MONTHS = {
  january: 1,
  jan: 1,
  february: 2,
  feb: 2,
  march: 3,
  mar: 3,
  april: 4,
  apr: 4,
  may: 5,
  june: 6,
  jun: 6,
  july: 7,
  jul: 7,
  august: 8,
  aug: 8,
  september: 9,
  sep: 9,
  sept: 9,
  october: 10,
  oct: 10,
  november: 11,
  nov: 11,
  december: 12,
  dec: 12
};

function makeUtcDate(y, m, d) {
  return new Date(Date.UTC(y, m - 1, d));
}

export function formatIsoDate(date) {
  if (!date) return 'TBD';
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDays(date, days) {
  return new Date(date.getTime() + days * 86400000);
}

export function todayUtc() {
  const now = new Date();
  return makeUtcDate(now.getUTCFullYear(), now.getUTCMonth() + 1, now.getUTCDate());
}

export function parseReleaseDate(raw) {
  const text = String(raw || '').trim().replace(/\s+/g, ' ');
  if (!text || /^(?:tbd|tba|unknown|none|n\/a|\?|-+)$/i.test(text)) return null;

  let m;
  if ((m = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/))) {
    return makeUtcDate(+m[1], +m[2], +m[3]);
  }
  if ((m = text.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/))) {
    return makeUtcDate(+m[3], +m[1], +m[2]);
  }
  if ((m = text.match(/^([A-Za-z]+)\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/i))) {
    const mo = MONTHS[m[1].toLowerCase()];
    if (mo) return makeUtcDate(+m[3], mo, +m[2]);
  }
  if ((m = text.match(/^([A-Za-z]+)\.?,?\s+(\d{4})$/i))) {
    const mo = MONTHS[m[1].toLowerCase()];
    if (mo) {
      const lastDay = new Date(Date.UTC(+m[2], mo, 0)).getUTCDate();
      return makeUtcDate(+m[2], mo, lastDay);
    }
  }
  if ((m = text.match(/^(\d{4})$/))) {
    return makeUtcDate(+m[1], 12, 31);
  }
  return null;
}

function nthWeekdayOfMonth(year, month, weekday, nth) {
  const first  = makeUtcDate(year, month, 1);
  const offset = (weekday - first.getUTCDay() + 7) % 7;
  return makeUtcDate(year, month, 1 + offset + (nth - 1) * 7);
}

function lastWeekdayOfMonth(year, month, weekday) {
  const last   = new Date(Date.UTC(year, month, 0));
  const offset = (last.getUTCDay() - weekday + 7) % 7;
  return makeUtcDate(year, month, last.getUTCDate() - offset);
}

function observedDate(date) {
  const dow = date.getUTCDay();
  if (dow === 6) return addDays(date, -1);
  if (dow === 0) return addDays(date, 1);
  return date;
}

export function isMarketHoliday(date) {
  const y = date.getUTCFullYear();
  const iso = formatIsoDate(date);
  const holidays = [
    observedDate(makeUtcDate(y, 1, 1)),              // New Year's Day
    nthWeekdayOfMonth(y, 1, 1, 3),                   // MLK Jr. Day
    nthWeekdayOfMonth(y, 2, 1, 3),                   // Presidents Day
    lastWeekdayOfMonth(y, 5, 1),                     // Memorial Day
    observedDate(makeUtcDate(y, 6, 19)),             // Juneteenth
    observedDate(makeUtcDate(y, 7, 4)),              // Independence Day
    nthWeekdayOfMonth(y, 9, 1, 1),                   // Labor Day
    observedDate(makeUtcDate(y, 12, 25))             // Christmas
  ];
  return holidays.some((h) => formatIsoDate(h) === iso);
}

function nextBusinessDay(date) {
  let d = date;
  while (d.getUTCDay() === 0 || d.getUTCDay() === 6 || isMarketHoliday(d)) {
    d = addDays(d, 1);
  }
  return d;
}

export function isWideRelease(movie) {
  const pat = String(movie.releasePattern || '').toLowerCase();
  if (pat.includes('wide')) return true;
  if (pat.includes('limited') || pat.includes('platform')) return false;
  const theaters = Number.parseInt(String(movie.theaters || '').replace(/[^0-9]/g, ''), 10) || 0;
  if (theaters >= 650) return true;
  return (movie.priceCents || 0) >= 1000;
}

export function isErcReporting(movie) {
  const pat   = String(movie.releasePattern || '').toLowerCase();
  const phase = String(movie.phase || '').toLowerCase();
  return !pat.includes('stream') && !pat.includes('non-erc') && !phase.includes('stream');
}

export function isDelistedOrInactive(movie) {
  const status = String(movie.status || '').toLowerCase();
  const phase  = String(movie.phase || '').toLowerCase();
  return status.includes('delist') || status.includes('inactive') || phase.includes('delist');
}

export function cashOutDateFor(movie, asOf) {
  const rel = parseReleaseDate(movie.releaseDate);
  const rawDelist = parseReleaseDate(movie.delistDate);
  if (rawDelist) {
    const tooEarly = rel && rawDelist < rel;
    const tooLate  = rel && (rawDelist - rel) / 86400000 > 100;
    const pastForActive = !isDelistedOrInactive(movie) && rawDelist < asOf;
    if (!tooEarly && !tooLate && !pastForActive) return rawDelist;
  }

  if (!rel) return null;
  // Friday of release week (Sunday maps back to preceding Friday)
  const dow = rel.getUTCDay(); // 0=Sun..6=Sat
  const daysToFriday = dow === 0 ? -2 : 5 - dow;
  const releaseFriday = addDays(rel, daysToFriday);
  const weeks = isWideRelease(movie) ? 3 : 11;
  const finalFriday = addDays(releaseFriday, weeks * 7);
  let monday = addDays(finalFriday, 3);
  while (isMarketHoliday(monday)) {
    monday = addDays(monday, 1);
  }
  return monday;
}

export function roundHalfToEven(value) {
  if (!Number.isFinite(value)) return 0;
  const sign = value < 0 ? -1 : 1;
  const abs = Math.abs(value);
  const floor = Math.floor(abs);
  const diff = abs - floor;
  let rounded = floor;
  if (diff > 0.5 || (diff === 0.5 && floor % 2 !== 0)) {
    rounded += 1;
  }
  return rounded === 0 ? 0 : sign * rounded;
}

export function divideHalfToEven(numerator, denominator) {
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator === 0) return 0;
  const sign = (numerator < 0) !== (denominator < 0) ? -1 : 1;
  const absNum = Math.abs(Math.trunc(numerator));
  const absDen = Math.abs(Math.trunc(denominator));
  const quotient = Math.floor(absNum / absDen);
  const remainder = absNum % absDen;
  const twiceRem = remainder * 2;
  let rounded = quotient;
  if (twiceRem > absDen || (twiceRem === absDen && quotient % 2 !== 0)) {
    rounded += 1;
  }
  return rounded === 0 ? 0 : sign * rounded;
}

export function decimalToCentsHalfToEven(raw) {
  const str = String(raw ?? '').trim().replace(/,/g, '');
  const match = str.match(/^([+-])?(\d*)(?:\.(\d*))?$/);
  if (!match || (!match[2] && !match[3])) return null;
  const sign = match[1] === '-' ? -1 : 1;
  const whole = match[2] ? Number.parseInt(match[2], 10) : 0;
  const frac = match[3] || '';
  const centsPart = Number.parseInt((frac + '00').slice(0, 2), 10);
  let baseCents = whole * 100 + centsPart;
  const rest = frac.slice(2);
  if (rest.length > 0) {
    const first = rest[0];
    const tailNonZero = /[1-9]/.test(rest.slice(1));
    if (first > '5' || (first === '5' && (tailNonZero || baseCents % 2 !== 0))) {
      baseCents += 1;
    }
  }
  return baseCents === 0 ? 0 : sign * baseCents;
}

export function grossInMillionsCents(grossCents) {
  if (!grossCents || grossCents <= 0) return 0;
  // Raw dollar grosses (>= $1,000 -> >= 100,000 cents) convert to H$1M units
  if (grossCents >= 100000) return divideHalfToEven(grossCents, 1000000);
  return grossCents;
}

export function tagGrossCents(movie, asOf = null) {
  let delisted = isDelistedOrInactive(movie);
  if (!delisted && asOf) {
    const cashOut = cashOutDateFor(movie, asOf);
    const adjDate = cashOut ? nextBusinessDay(addDays(cashOut, 1)) : null;
    delisted = !!(adjDate && asOf >= adjDate);
  }
  const raw = delisted
    ? grossInMillionsCents(movie.grossCents)
    : ((movie.priceCents || 0) > 0 ? movie.priceCents : grossInMillionsCents(movie.grossCents));
  return Math.min(raw, MAX_TAG_GROSS_CENTS);
}

export function noErcCashOut(movie, asOf = todayUtc()) {
  if (!movie) return true;
  const gross = movie.grossCents || 0;
  const price = movie.priceCents || 0;
  const cashOut  = cashOutDateFor(movie, asOf);
  const adjDate  = cashOut ? nextBusinessDay(addDays(cashOut, 1)) : null;
  const delisted = isDelistedOrInactive(movie) || !!(adjDate && asOf >= adjDate);
  if (delisted && gross <= 0) return true;

  const rel = parseReleaseDate(movie.releaseDate);
  const phase = String(movie.phase || '').toLowerCase();
  const released = phase.includes('release') || !!(rel && rel <= asOf);
  if (released && gross <= 0 && price <= 1) return true;

  if (rel && gross <= 0) {
    const dow = rel.getUTCDay();
    const baseMonday = addDays(rel, dow === 0 ? 1 : 8 - dow);
    const grossUpdateDay = nextBusinessDay(baseMonday);
    if (asOf > grossUpdateDay) return true;
  }

  return false;
}

export function hasExactReleaseDate(raw) {
  const text = String(raw || '').trim().replace(/\s+/g, ' ');
  if (!text) return false;
  return /^(\d{4})-(\d{1,2})-(\d{1,2})$/.test(text) ||
    /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.test(text) ||
    /^([A-Za-z]+)\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/i.test(text);
}

export function hasUpcomingReleaseCredits(credits, asOf = todayUtc(), cachedBySymbol = {}) {
  const maxDays = 12 * 7;
  return Array.from(credits || []).some((c) => {
    const cached = c?.symbol ? cachedBySymbol[c.symbol] : null;
    if (cached) {
      if (!isErcReporting(cached) || noErcCashOut(cached, asOf)) return false;
      const cashOut = cashOutDateFor(cached, asOf);
      const adjDate = cashOut ? nextBusinessDay(addDays(cashOut, 1)) : null;
      const delistedByDate = adjDate && asOf >= adjDate;
      if (isDelistedOrInactive(cached) || delistedByDate) return false;
      return !!parseReleaseDate(cached.releaseDate);
    }

    if (!hasExactReleaseDate(c?.dateText)) return false;
    const d = parseReleaseDate(c?.dateText);
    if (!d) return false;
    const ageDays = (asOf.getTime() - d.getTime()) / 86400000;
    return d >= asOf || ageDays <= maxDays;
  });
}

export function isValidHistoricalTagMovie(movie, asOf = todayUtc()) {
  if (!movie || !isErcReporting(movie)) return false;
  const cashOut = cashOutDateFor(movie, asOf);
  const adjDate = cashOut ? nextBusinessDay(addDays(cashOut, 1)) : null;
  const delistedByDate = adjDate && asOf >= adjDate;
  if (!isDelistedOrInactive(movie) && !delistedByDate) return false;
  return tagGrossCents(movie, asOf) > 0;
}

export function formatMoney(cents) {
  const sign = cents < 0 ? '-' : '';
  return `${sign}${(Math.abs(cents) / 100).toFixed(2)}`;
}

export function formatSignedMoney(cents) {
  const sign = cents >= 0 ? '+' : '-';
  return `${sign}${(Math.abs(cents) / 100).toFixed(2)}`;
}

export function formatGroupedMoney(cents) {
  return (Math.abs(cents) / 100).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
}

export function clampMoneyInput(raw) {
  let cleaned = String(raw || '').replace(/[^0-9.]/g, '');
  const dotIdx = cleaned.indexOf('.');
  if (dotIdx !== -1) {
    cleaned = cleaned.slice(0, dotIdx + 1) + cleaned.slice(dotIdx + 1).replace(/\./g, '');
    const [whole, frac] = cleaned.split('.');
    cleaned = `${whole.slice(0, 3)}.${frac.slice(0, 2)}`;
  } else {
    cleaned = cleaned.slice(0, 3);
  }
  const num = Number.parseFloat(cleaned);
  if (Number.isFinite(num) && num > MAX_TAG_GROSS_CENTS / 100) {
    return formatMoney(MAX_TAG_GROSS_CENTS);
  }
  return cleaned;
}

export function parseCappedGrossCents(raw, minCents = 0) {
  const cents = decimalToCentsHalfToEven(raw);
  if (cents === null || cents < 0) return null;
  return Math.min(MAX_TAG_GROSS_CENTS, Math.max(minCents, cents));
}

function minTagGrossCents(movie) {
  return Math.min(MAX_TAG_GROSS_CENTS, grossInMillionsCents(movie?.grossCents || 0));
}

function effectiveTagGrossCents(movie, asOf, grossOverrides = {}) {
  const minCents = minTagGrossCents(movie);
  if (grossOverrides && Object.hasOwn(grossOverrides, movie.symbol)) {
    const val = grossOverrides[movie.symbol];
    if (Number.isFinite(val)) {
      return Math.min(Math.max(minCents, roundHalfToEven(val)), MAX_TAG_GROSS_CENTS);
    }
  }
  return Math.max(minCents, tagGrossCents(movie, asOf));
}

export function calculateStarBondEaps(starBond, movies, asOf = todayUtc(), grossOverrides = {}) {
  const seen = new Set();
  const unique = [];
  for (const m of movies) {
    if (!m || !m.symbol || seen.has(m.symbol)) continue;
    seen.add(m.symbol);
    unique.push(m);
  }

  const delisted = [];
  const activeWithRelease = [];

  for (const m of unique) {
    if (!isErcReporting(m) || noErcCashOut(m, asOf)) continue;
    const cashOut = cashOutDateFor(m, asOf);
    const adjDate = cashOut ? nextBusinessDay(addDays(cashOut, 1)) : null;
    const delistedByDate = adjDate && asOf >= adjDate;

    if (isDelistedOrInactive(m) || delistedByDate) {
      if (tagGrossCents(m, asOf) > 0) {
        delisted.push({ movie: m, relDate: parseReleaseDate(m.releaseDate) });
      }
    } else if (parseReleaseDate(m.releaseDate)) {
      activeWithRelease.push({
        movie: m,
        cashOut,
        adjDate,
        relDate: parseReleaseDate(m.releaseDate)
      });
    }
  }

  // Trailing 5 historical delisted films in ascending release order
  delisted.sort((a, b) => {
    const ta = a.relDate ? a.relDate.getTime() : 0;
    const tb = b.relDate ? b.relDate.getTime() : 0;
    return ta - tb ||
      (tagGrossCents(a.movie, asOf) - tagGrossCents(b.movie, asOf)) ||
      a.movie.symbol.localeCompare(b.movie.symbol);
  });
  let currentTag = delisted.slice(-MAX_TAG_SIZE).map((d) => ({
    symbol: d.movie.symbol,
    name: d.movie.name,
    grossCents: tagGrossCents(d.movie, asOf),
    minGrossCents: minTagGrossCents(d.movie)
  }));

  // Sort active movies with release dates chronologically by cash-out / release / gross
  activeWithRelease.sort((a, b) => {
    const ca = a.cashOut ? a.cashOut.getTime() : Number.MAX_SAFE_INTEGER;
    const cb = b.cashOut ? b.cashOut.getTime() : Number.MAX_SAFE_INTEGER;
    if (ca !== cb) return ca - cb;
    const ra = a.relDate ? a.relDate.getTime() : Number.MAX_SAFE_INTEGER;
    const rb = b.relDate ? b.relDate.getTime() : Number.MAX_SAFE_INTEGER;
    return ra - rb ||
      (effectiveTagGrossCents(a.movie, asOf, grossOverrides) - effectiveTagGrossCents(b.movie, asOf, grossOverrides)) ||
      a.movie.symbol.localeCompare(b.movie.symbol);
  });

  // Group scheduled movies sharing the same cash-out date into a single adjust
  const groups = [];
  const groupByKey = new Map();
  for (const item of activeWithRelease) {
    const key = item.cashOut ? formatIsoDate(item.cashOut) : `TBD:${item.movie.symbol}`;
    let group = groupByKey.get(key);
    if (!group) {
      group = [];
      groupByKey.set(key, group);
      groups.push(group);
    }
    group.push(item);
  }

  const rows = [];
  let prevPriceCents = starBond.priceCents || 0;

  for (const group of groups) {
    const addedEntries = group.map((item) => ({
      symbol: item.movie.symbol,
      name: item.movie.name,
      grossCents: effectiveTagGrossCents(item.movie, asOf, grossOverrides),
      minGrossCents: minTagGrossCents(item.movie)
    }));
    const nextTag = [...currentTag, ...addedEntries].slice(-MAX_TAG_SIZE);
    currentTag = nextTag;

    if (nextTag.length < 2) continue;

    // Display the movie in the same-date group with the largest TAG gross
    const leadItem = group.reduce((best, cur) => (
      effectiveTagGrossCents(cur.movie, asOf, grossOverrides) >= effectiveTagGrossCents(best.movie, asOf, grossOverrides) ? cur : best
    ), group[0]);

    const divisor = Math.min(Math.max(nextTag.length, MIN_DIVISOR), MAX_TAG_SIZE);
    const totalGrossCents = nextTag.reduce((sum, e) => sum + e.grossCents, 0);
    const eapCents = divideHalfToEven(totalGrossCents, divisor);
    const changeCents = eapCents - prevPriceCents;
    const droiPct = prevPriceCents > 0 ? (changeCents / prevPriceCents) * 100 : 0;

    rows.push({
      adjustDate:  leadItem.adjDate ? formatIsoDate(leadItem.adjDate) : 'TBD',
      releaseDate: leadItem.relDate ? formatIsoDate(leadItem.relDate) : 'TBD',
      symbol: leadItem.movie.symbol,
      movieName: leadItem.movie.name,
      prevPriceCents,
      isFirst: rows.length === 0,
      eapCents,
      changeCents,
      droiPct,
      divisor,
      totalGrossCents,
      tagMovies: [...nextTag].reverse()
    });

    prevPriceCents = eapCents;
  }

  return rows;
}
