import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateStarBondEaps,
  cashOutDateFor,
  clampMoneyInput,
  decimalToCentsHalfToEven,
  divideHalfToEven,
  formatGroupedMoney,
  formatIsoDate,
  formatMoney,
  formatSignedMoney,
  grossInMillionsCents,
  hasExactReleaseDate,
  hasUpcomingReleaseCredits,
  isDelistedOrInactive,
  isErcReporting,
  isMarketHoliday,
  isValidHistoricalTagMovie,
  isWideRelease,
  noErcCashOut,
  parseCappedGrossCents,
  parseReleaseDate,
  roundHalfToEven,
  tagGrossCents
} from '../lib/eap_engine.js';

function utc(y, m, d) {
  return new Date(Date.UTC(y, m - 1, d));
}

test('parseReleaseDate and hasExactReleaseDate handle ISO, US, named, ordinal, month/year, and vague dates', () => {
  assert.equal(formatIsoDate(parseReleaseDate('2026-12-25')), '2026-12-25');
  assert.equal(formatIsoDate(parseReleaseDate('11/13/2026')), '2026-11-13');
  assert.equal(formatIsoDate(parseReleaseDate('11-13-2026')), '2026-11-13');
  assert.equal(formatIsoDate(parseReleaseDate('Nov 13, 2026')), '2026-11-13');
  assert.equal(formatIsoDate(parseReleaseDate('Nov. 3rd, 2026')), '2026-11-03');
  assert.equal(formatIsoDate(parseReleaseDate('May 2026')), '2026-05-31');
  assert.equal(formatIsoDate(parseReleaseDate('Feb 2028')), '2028-02-29');
  assert.equal(formatIsoDate(parseReleaseDate('2026')), '2026-12-31');
  assert.equal(parseReleaseDate('TBD'), null);
  assert.equal(parseReleaseDate('N/A'), null);
  assert.equal(parseReleaseDate('---'), null);
  assert.equal(formatIsoDate(null), 'TBD');

  assert.equal(hasExactReleaseDate('2026-12-25'), true);
  assert.equal(hasExactReleaseDate('11-13-2026'), true);
  assert.equal(hasExactReleaseDate('Nov 13, 2026'), true);
  assert.equal(hasExactReleaseDate('May 2026'), false);
  assert.equal(hasExactReleaseDate('2026'), false);
  assert.equal(hasExactReleaseDate('Fall 2026'), false);
  assert.equal(hasExactReleaseDate(''), false);
});

test('isMarketHoliday matches the 8 HSX observed holidays and excludes Good Friday and Thanksgiving', () => {
  // 2026 observed holidays
  assert.equal(isMarketHoliday(utc(2026, 1, 1)), true);   // New Year's Day (Thu)
  assert.equal(isMarketHoliday(utc(2026, 1, 19)), true);  // MLK Jr. Day
  assert.equal(isMarketHoliday(utc(2026, 2, 16)), true);  // Presidents' Day
  assert.equal(isMarketHoliday(utc(2026, 5, 25)), true);  // Memorial Day
  assert.equal(isMarketHoliday(utc(2026, 6, 19)), true);  // Juneteenth (Fri)
  assert.equal(isMarketHoliday(utc(2026, 7, 3)), true);   // Independence Day (Sat -> Fri Jul 3)
  assert.equal(isMarketHoliday(utc(2026, 7, 4)), false);
  assert.equal(isMarketHoliday(utc(2026, 9, 7)), true);   // Labor Day
  assert.equal(isMarketHoliday(utc(2026, 12, 25)), true); // Christmas (Fri)

  // Sunday holiday observed on Monday (July 4, 2027 is Sunday -> Mon Jul 5)
  assert.equal(isMarketHoliday(utc(2027, 7, 5)), true);

  // Non-HSX holidays per EAP_RULES.md
  assert.equal(isMarketHoliday(utc(2026, 4, 3)), false);   // Good Friday 2026
  assert.equal(isMarketHoliday(utc(2026, 11, 26)), false); // Thanksgiving 2026
  assert.equal(isMarketHoliday(utc(2026, 10, 12)), false); // Columbus Day 2026
});

test('isWideRelease, isErcReporting, and isDelistedOrInactive classify movies accurately', () => {
  assert.equal(isWideRelease({ releasePattern: 'Wide', theaters: '10', priceCents: 100 }), true);
  assert.equal(isWideRelease({ releasePattern: 'Limited', theaters: '3000', priceCents: 5000 }), false);
  assert.equal(isWideRelease({ releasePattern: 'Platform', theaters: '3000', priceCents: 5000 }), false);
  assert.equal(isWideRelease({ releasePattern: '', theaters: '650', priceCents: 100 }), true);
  assert.equal(isWideRelease({ releasePattern: '', theaters: '1,200', priceCents: 100 }), true);
  assert.equal(isWideRelease({ releasePattern: '', theaters: '649', priceCents: 999 }), false);
  assert.equal(isWideRelease({ releasePattern: '', theaters: '0', priceCents: 1000 }), true);

  assert.equal(isErcReporting({ releasePattern: 'Wide', phase: 'Release' }), true);
  assert.equal(isErcReporting({ releasePattern: 'Streaming', phase: 'Release' }), false);
  assert.equal(isErcReporting({ releasePattern: 'Non-ERC', phase: 'Release' }), false);
  assert.equal(isErcReporting({ releasePattern: '', phase: 'Streaming' }), false);

  assert.equal(isDelistedOrInactive({ status: 'Active', phase: 'Release' }), false);
  assert.equal(isDelistedOrInactive({ status: 'Delisted', phase: 'Release' }), true);
  assert.equal(isDelistedOrInactive({ status: 'Inactive', phase: 'Release' }), true);
  assert.equal(isDelistedOrInactive({ status: 'Active', phase: 'Delisted' }), true);
});

test('cashOutDateFor applies 4-week wide / 12-week limited rules, Sunday mapping, holiday shifts, and explicit delistDate validation', () => {
  // Memorial Day 2026 is Monday 2026-05-25; wide release on 2026-05-01 cashes out 4 weeks later -> shifts to Tue 2026-05-26
  const wideMovie = {
    symbol: 'WIDE1',
    releaseDate: '2026-05-01',
    releasePattern: 'Wide',
    priceCents: 5000
  };
  assert.equal(formatIsoDate(cashOutDateFor(wideMovie, utc(2026, 4, 1))), '2026-05-26');

  // Limited release: 12 weeks (release_friday + 77d + 3d = 2026-07-20)
  const limitedMovie = {
    symbol: 'LIM1',
    releaseDate: '2026-05-01',
    releasePattern: 'Limited',
    priceCents: 500
  };
  assert.equal(formatIsoDate(cashOutDateFor(limitedMovie, utc(2026, 4, 1))), '2026-07-20');

  // Sunday release maps back to preceding Friday (2026-05-03 Sun -> Fri 2026-05-01 -> same 4-week cash-out 2026-05-26)
  const sundayWide = {
    symbol: 'SUN1',
    releaseDate: '2026-05-03',
    releasePattern: 'Wide',
    priceCents: 5000
  };
  assert.equal(formatIsoDate(cashOutDateFor(sundayWide, utc(2026, 4, 1))), '2026-05-26');

  // Explicit delistDate used when valid
  const explicitValid = {
    symbol: 'EXP1',
    releaseDate: '2026-05-01',
    delistDate: '2026-06-08',
    releasePattern: 'Wide',
    status: 'Active',
    priceCents: 5000
  };
  assert.equal(formatIsoDate(cashOutDateFor(explicitValid, utc(2026, 4, 1))), '2026-06-08');

  // Explicit delistDate rejected when before releaseDate, >100 days after releaseDate, or in the past for an active film
  const tooEarly = { ...explicitValid, delistDate: '2026-04-20' };
  const tooLate = { ...explicitValid, delistDate: '2026-09-01' };
  const pastForActive = { ...explicitValid, delistDate: '2026-05-15' };
  assert.equal(formatIsoDate(cashOutDateFor(tooEarly, utc(2026, 4, 1))), '2026-05-26');
  assert.equal(formatIsoDate(cashOutDateFor(tooLate, utc(2026, 4, 1))), '2026-05-26');
  assert.equal(formatIsoDate(cashOutDateFor(pastForActive, utc(2026, 5, 20))), '2026-05-26');

  // Missing releaseDate and delistDate returns null
  assert.equal(cashOutDateFor({ symbol: 'NONE1', releaseDate: 'TBD' }, utc(2026, 4, 1)), null);
});

test('grossInMillionsCents and tagGrossCents cap at H$250.00, convert dollar grosses, and handle delisted-by-date', () => {
  assert.equal(grossInMillionsCents(0), 0);
  assert.equal(grossInMillionsCents(-500), 0);
  assert.equal(grossInMillionsCents(99999), 99999);
  assert.equal(grossInMillionsCents(100000), 0); // $1,000 raw -> rounds to 0.00M
  assert.equal(grossInMillionsCents(4784519500), 4785);

  const activeHigh = { symbol: 'BIG1', priceCents: 30037, grossCents: 0, status: 'Active', phase: 'Wrap' };
  assert.equal(tagGrossCents(activeHigh), 25000);

  // Active film with priceCents 0 falls back to grossInMillionsCents
  const activeZeroPrice = { symbol: 'FALL1', priceCents: 0, grossCents: 1200000000, status: 'Active', phase: 'Release' };
  assert.equal(tagGrossCents(activeZeroPrice), 1200);

  const delistedHigh = { symbol: 'OLD1', priceCents: 0, grossCents: 4784519500, status: 'Delisted', phase: 'Delisted' };
  assert.equal(tagGrossCents(delistedHigh), 4785);

  // Active-status film whose adjustDate has passed uses reported gross when asOf is supplied
  const pastAdjust = {
    symbol: 'STALE1',
    releaseDate: '2026-01-02',
    releasePattern: 'Wide',
    status: 'Active',
    phase: 'Release',
    priceCents: 8000,
    grossCents: 4200000000
  };
  assert.equal(tagGrossCents(pastAdjust, utc(2026, 3, 1)), 4200);
  assert.equal(tagGrossCents(pastAdjust, utc(2026, 1, 15)), 8000);
});

test('noErcCashOut and isValidHistoricalTagMovie handle zero-gross, $0.01 floor, and holiday-shifted grossUpdateDay', () => {
  assert.equal(noErcCashOut(null, utc(2026, 6, 1)), true);

  // Delisted with zero gross
  assert.equal(noErcCashOut({ symbol: 'Z1', status: 'Delisted', phase: 'Delisted', grossCents: 0, priceCents: 500 }, utc(2026, 6, 1)), true);

  // Released with $0.01 floor and zero gross
  assert.equal(noErcCashOut({ symbol: 'PENNY', releaseDate: '2026-06-05', status: 'Active', phase: 'Release', grossCents: 0, priceCents: 1 }, utc(2026, 6, 6)), true);

  // Opening weekend before Memorial Day (Fri 2026-05-22 -> Monday 2026-05-25 is holiday -> grossUpdateDay is Tue 2026-05-26)
  const memWknd = { symbol: 'MEM1', releaseDate: '2026-05-22', releasePattern: 'Wide', status: 'Active', phase: 'Release', grossCents: 0, priceCents: 1500 };
  assert.equal(noErcCashOut(memWknd, utc(2026, 5, 25)), false);
  assert.equal(noErcCashOut(memWknd, utc(2026, 5, 26)), false);
  assert.equal(noErcCashOut(memWknd, utc(2026, 5, 27)), true);

  // isValidHistoricalTagMovie
  assert.equal(isValidHistoricalTagMovie({ symbol: 'STR1', releasePattern: 'Streaming', status: 'Delisted', grossCents: 500000000 }, utc(2026, 6, 1)), false);
  assert.equal(isValidHistoricalTagMovie({ symbol: 'ACT1', releaseDate: '2026-12-18', releasePattern: 'Wide', status: 'Active', priceCents: 5000, grossCents: 0 }, utc(2026, 6, 1)), false);
  assert.equal(isValidHistoricalTagMovie({ symbol: 'ZERO1', status: 'Delisted', grossCents: 0 }, utc(2026, 6, 1)), false);
  assert.equal(isValidHistoricalTagMovie({ symbol: 'OK1', status: 'Delisted', grossCents: 1500000000 }, utc(2026, 6, 1)), true);
  assert.equal(isValidHistoricalTagMovie({ symbol: 'BYDATE', releaseDate: '2026-01-02', releasePattern: 'Wide', status: 'Active', priceCents: 5000, grossCents: 2000000000 }, utc(2026, 3, 1)), true);
});

test('money formatting and input clamping helpers handle edge cases cleanly', () => {
  assert.equal(formatMoney(0), '0.00');
  assert.equal(formatMoney(1234), '12.34');
  assert.equal(formatMoney(-50), '-0.50');

  assert.equal(formatSignedMoney(0), '+0.00');
  assert.equal(formatSignedMoney(1234), '+12.34');
  assert.equal(formatSignedMoney(-1234), '-12.34');

  assert.equal(formatGroupedMoney(123456789), '1,234,567.89');
  assert.equal(formatGroupedMoney(-500000), '5,000.00');

  assert.equal(clampMoneyInput('$12a3.456'), '123.45');
  assert.equal(clampMoneyInput('12.3.4'), '12.34');
  assert.equal(clampMoneyInput('1234'), '123');
  assert.equal(clampMoneyInput('250.01'), '250.00');
  assert.equal(clampMoneyInput('999'), '250.00');
  assert.equal(clampMoneyInput(''), '');

  assert.equal(parseCappedGrossCents('125.50'), 12550);
  assert.equal(parseCappedGrossCents('300.00'), 25000);
  assert.equal(parseCappedGrossCents('50.00', 8000), 8000);
  assert.equal(parseCappedGrossCents('-5'), null);
  assert.equal(parseCappedGrossCents('abc'), null);
  assert.equal(parseCappedGrossCents(''), null);
});

test('calculateStarBondEaps chains EAPs chronologically with max-5 window and H$250 cap', () => {
  const bond = { symbol: 'AMACK', priceCents: 6780 };
  const movies = [
    { symbol: 'ELVTN', name: 'Elevation', releaseDate: '2024-11-08', status: 'Delisted', phase: 'Delisted', grossCents: 213000000 },
    { symbol: 'CAPA4', name: 'Captain America', releaseDate: '2025-02-14', status: 'Delisted', phase: 'Delisted', grossCents: 20050000000 },
    { symbol: 'SNEKS', name: 'Sneaks', releaseDate: '2025-04-18', status: 'Delisted', phase: 'Delisted', grossCents: 85000000 },
    { symbol: 'DSRTW', name: 'Desert Warrior', releaseDate: '2025-09-20', status: 'Delisted', phase: 'Delisted', grossCents: 49000000 },
    { symbol: 'AVNG5', name: 'Avengers: Doomsday', releaseDate: '2026-12-18', status: 'Active', phase: 'Release', releasePattern: 'Wide', priceCents: 30000, grossCents: 0 },
    { symbol: 'AVNG6', name: 'Avengers: Secret Wars', releaseDate: '2027-12-17', status: 'Active', phase: 'Production', releasePattern: 'Wide', priceCents: 25000, grossCents: 0 }
  ];

  const rows = calculateStarBondEaps(bond, movies, utc(2026, 6, 1));
  assert.equal(rows.length, 2);

  // Row 1: (213 + 20050 + 85 + 49 + 25000) / 5 = 45397 / 5 = 9079 (H$90.79), vs current H$67.80 -> +22.99
  assert.equal(rows[0].symbol, 'AVNG5');
  assert.equal(rows[0].isFirst, true);
  assert.equal(rows[0].divisor, 5);
  assert.equal(rows[0].prevPriceCents, 6780);
  assert.equal(rows[0].eapCents, 9079);
  assert.equal(rows[0].changeCents, 2299);

  // Row 2: drops ELVTN (213), adds AVNG6 (25000) -> 70184 / 5 = 14037 (H$140.37), vs prior EAP 90.79 -> +49.58
  assert.equal(rows[1].symbol, 'AVNG6');
  assert.equal(rows[1].isFirst, false);
  assert.equal(rows[1].divisor, 5);
  assert.equal(rows[1].prevPriceCents, 9079);
  assert.equal(rows[1].eapCents, 14037);
  assert.equal(rows[1].changeCents, 4958);
});

test('calculateStarBondEaps enforces <2 skip and MIN_DIVISOR=3 for 2- and 3-movie tags and divisor=4 for 4-movie tags', () => {
  const bond = { symbol: 'NEWB1', priceCents: 1000 };
  const movies = [
    { symbol: 'M1', name: 'Movie 1', releaseDate: '2026-07-03', status: 'Active', phase: 'Release', releasePattern: 'Wide', priceCents: 3000, grossCents: 0 },
    { symbol: 'M2', name: 'Movie 2', releaseDate: '2026-09-04', status: 'Active', phase: 'Wrap', releasePattern: 'Wide', priceCents: 6000, grossCents: 0 },
    { symbol: 'M3', name: 'Movie 3', releaseDate: '2026-11-06', status: 'Active', phase: 'Wrap', releasePattern: 'Wide', priceCents: 9000, grossCents: 0 },
    { symbol: 'M4', name: 'Movie 4', releaseDate: '2027-01-08', status: 'Active', phase: 'Production', releasePattern: 'Wide', priceCents: 12000, grossCents: 0 }
  ];

  const rows = calculateStarBondEaps(bond, movies, utc(2026, 6, 1));
  // M1 alone -> 1 movie (<2) -> skipped; M2 -> 2 movies (div 3); M3 -> 3 movies (div 3); M4 -> 4 movies (div 4)
  assert.equal(rows.length, 3);

  assert.equal(rows[0].symbol, 'M2');
  assert.equal(rows[0].isFirst, true);
  assert.equal(rows[0].divisor, 3);
  assert.equal(rows[0].eapCents, Math.round((3000 + 6000) / 3));

  assert.equal(rows[1].symbol, 'M3');
  assert.equal(rows[1].divisor, 3);
  assert.equal(rows[1].eapCents, Math.round((3000 + 6000 + 9000) / 3));

  assert.equal(rows[2].symbol, 'M4');
  assert.equal(rows[2].divisor, 4);
  assert.equal(rows[2].eapCents, Math.round((3000 + 6000 + 9000 + 12000) / 4));
});

test('calculateStarBondEaps deduplicates symbols, excludes streaming, trims >5 historical films, and values delisted-by-date using gross', () => {
  const bond = { symbol: 'VET1', priceCents: 5000 };
  const movies = [
    { symbol: 'H0', name: 'Oldest', releaseDate: '2022-01-01', status: 'Delisted', phase: 'Delisted', grossCents: 9900000000 },
    { symbol: 'H1', name: 'Hist 1', releaseDate: '2023-01-01', status: 'Delisted', phase: 'Delisted', grossCents: 1000000000 },
    { symbol: 'H2', name: 'Hist 2', releaseDate: '2024-01-01', status: 'Delisted', phase: 'Delisted', grossCents: 2000000000 },
    { symbol: 'H3', name: 'Hist 3', releaseDate: '2024-06-01', status: 'Delisted', phase: 'Delisted', grossCents: 3000000000 },
    { symbol: 'H4', name: 'Hist 4', releaseDate: '2025-01-01', status: 'Delisted', phase: 'Delisted', grossCents: 4000000000 },
    // Active in cache, but already past adjustDate as of 2026-06-01 -> delistedByDate, must use reported gross (5000) not priceCents (9999)
    { symbol: 'H5', name: 'Past Adjust', releaseDate: '2026-01-02', status: 'Active', phase: 'Release', releasePattern: 'Wide', priceCents: 9999, grossCents: 5000000000 },
    // Duplicate of H5 (should be ignored)
    { symbol: 'H5', name: 'Past Adjust Dup', releaseDate: '2026-01-02', status: 'Active', phase: 'Release', releasePattern: 'Wide', priceCents: 100, grossCents: 100000000 },
    // Streaming film (should be excluded)
    { symbol: 'STRM', name: 'Stream Only', releaseDate: '2026-08-01', status: 'Active', phase: 'Release', releasePattern: 'Streaming', priceCents: 8000, grossCents: 0 },
    { symbol: 'NEXT1', name: 'Next Film', releaseDate: '2026-10-02', status: 'Active', phase: 'Wrap', releasePattern: 'Wide', priceCents: 6000, grossCents: 0 }
  ];

  const rows = calculateStarBondEaps(bond, movies, utc(2026, 6, 1));
  assert.equal(rows.length, 1);
  // H0 trimmed before start; NEXT1 drops H1 -> [NEXT1(6000), H5(5000), H4(4000), H3(3000), H2(2000)]
  assert.deepEqual(rows[0].tagMovies.map((m) => [m.symbol, m.grossCents]), [
    ['NEXT1', 6000],
    ['H5', 5000],
    ['H4', 4000],
    ['H3', 3000],
    ['H2', 2000]
  ]);
  assert.equal(rows[0].eapCents, 4000);
});

test('hasUpcomingReleaseCredits ignores vague/undated credits, respects 84-day lookback, and checks cached film state', () => {
  const asOf = utc(2026, 6, 1);
  assert.equal(hasUpcomingReleaseCredits([{ symbol: 'VAG1', dateText: '2026' }], asOf), false);
  assert.equal(hasUpcomingReleaseCredits([{ symbol: 'NODATE1', dateText: '' }], asOf), false);
  assert.equal(hasUpcomingReleaseCredits([{ symbol: 'OLD1', dateText: '2024-01-01' }], asOf), false);
  assert.equal(hasUpcomingReleaseCredits([{ symbol: 'FUT1', dateText: '2026-12-18' }], asOf), true);

  // 84 days before 2026-06-01 is 2026-03-09 (included); 85 days before is 2026-03-08 (excluded)
  assert.equal(hasUpcomingReleaseCredits([{ symbol: 'EDGE84', dateText: '2026-03-09' }], asOf), true);
  assert.equal(hasUpcomingReleaseCredits([{ symbol: 'EDGE85', dateText: '2026-03-08' }], asOf), false);

  const cached = {
    OLDW1: { symbol: 'OLDW1', releaseDate: '2026-04-01', releasePattern: 'Wide', status: 'Delisted', phase: 'Delisted', grossCents: 100000000 },
    SING3: { symbol: 'SING3', releaseDate: '', status: 'Active', phase: 'Production', priceCents: 1200 },
    STRM1: { symbol: 'STRM1', releaseDate: '2026-08-01', releasePattern: 'Streaming', status: 'Active', priceCents: 5000 },
    NOGROSS: { symbol: 'NOGROSS', releaseDate: '2026-05-01', releasePattern: 'Limited', status: 'Active', phase: 'Release', priceCents: 50, grossCents: 0 },
    LIVE1: { symbol: 'LIVE1', releaseDate: '2026-09-04', releasePattern: 'Wide', status: 'Active', phase: 'Wrap', priceCents: 4000, grossCents: 0 }
  };
  assert.equal(hasUpcomingReleaseCredits([{ symbol: 'OLDW1', dateText: '2026-04-01' }], asOf, cached), false);
  assert.equal(hasUpcomingReleaseCredits([{ symbol: 'SING3', dateText: '' }], asOf, cached), false);
  assert.equal(hasUpcomingReleaseCredits([{ symbol: 'STRM1', dateText: '2026-08-01' }], asOf, cached), false);
  assert.equal(hasUpcomingReleaseCredits([{ symbol: 'NOGROSS', dateText: '2026-05-01' }], asOf, cached), false);
  assert.equal(hasUpcomingReleaseCredits([{ symbol: 'LIVE1', dateText: '' }], asOf, cached), true);
});

test('calculateStarBondEaps combines same-date delistings into one adjust showing the largest gross', () => {
  const bond = { symbol: 'FPUGH', priceCents: 17607 };
  const movies = [
    { symbol: 'HIST1', name: 'Hist 1', releaseDate: '2024-01-01', status: 'Delisted', phase: 'Delisted', grossCents: 1000000000 },
    { symbol: 'HIST2', name: 'Hist 2', releaseDate: '2024-06-01', status: 'Delisted', phase: 'Delisted', grossCents: 2000000000 },
    { symbol: 'HIST3', name: 'Hist 3', releaseDate: '2025-01-01', status: 'Delisted', phase: 'Delisted', grossCents: 3000000000 },
    { symbol: 'HIST4', name: 'Hist 4', releaseDate: '2025-06-01', status: 'Delisted', phase: 'Delisted', grossCents: 4000000000 },
    { symbol: 'HIST5', name: 'Hist 5', releaseDate: '2026-01-01', status: 'Delisted', phase: 'Delisted', grossCents: 5000000000 },
    { symbol: 'DUNE3', name: 'Dune: Part Three', releaseDate: '2026-12-18', status: 'Active', phase: 'Release', releasePattern: 'Wide', priceCents: 23079, grossCents: 0 },
    { symbol: 'AVNG5', name: 'Avengers: Doomsday', releaseDate: '2026-12-18', status: 'Active', phase: 'Release', releasePattern: 'Wide', priceCents: 30000, grossCents: 0 },
    { symbol: 'AVNG6', name: 'Avengers: Secret Wars', releaseDate: '2027-12-17', status: 'Active', phase: 'Production', releasePattern: 'Wide', priceCents: 25000, grossCents: 0 }
  ];

  const rows = calculateStarBondEaps(bond, movies, utc(2026, 12, 19));
  assert.equal(rows.length, 2);

  // 2027-01-12: single adjust adding DUNE3 (230.79) + AVNG5 (250.00), dropping HIST1 + HIST2, showing AVNG5
  assert.equal(rows[0].adjustDate, '2027-01-12');
  assert.equal(rows[0].symbol, 'AVNG5');
  assert.deepEqual(rows[0].tagMovies.map((m) => m.symbol), ['AVNG5', 'DUNE3', 'HIST5', 'HIST4', 'HIST3']);
  assert.equal(rows[0].eapCents, Math.round((25000 + 23079 + 5000 + 4000 + 3000) / 5));

  // AVNG6 drops HIST3, keeping [AVNG6, AVNG5, DUNE3, HIST5, HIST4]
  assert.equal(rows[1].symbol, 'AVNG6');
  assert.deepEqual(rows[1].tagMovies.map((m) => m.symbol), ['AVNG6', 'AVNG5', 'DUNE3', 'HIST5', 'HIST4']);
});

test('calculateStarBondEaps skips released no-gross films past opening box-office update and delisted zero-gross films', () => {
  const bond = { symbol: 'KNEWT', priceCents: 15000 };
  const movies = [
    { symbol: 'HIST1', name: 'Hist 1', releaseDate: '2024-01-01', status: 'Delisted', phase: 'Delisted', grossCents: 1000000000 },
    { symbol: 'HIST2', name: 'Hist 2', releaseDate: '2024-06-01', status: 'Delisted', phase: 'Delisted', grossCents: 2000000000 },
    { symbol: 'HIST3', name: 'Hist 3', releaseDate: '2025-01-01', status: 'Delisted', phase: 'Delisted', grossCents: 3000000000 },
    { symbol: 'DRMQL', name: 'Dreamquil', releaseDate: '2026-10-16', status: 'Active', phase: 'Release', releasePattern: 'limited', priceCents: 10, grossCents: 0 },
    { symbol: 'AVNG5', name: 'Avengers: Doomsday', releaseDate: '2026-12-18', status: 'Active', phase: 'Release', releasePattern: 'Wide', priceCents: 25000, grossCents: 0 }
  ];

  const rows = calculateStarBondEaps(bond, movies, utc(2026, 12, 19));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].symbol, 'AVNG5');
  assert.deepEqual(rows[0].tagMovies.map((m) => m.symbol), ['AVNG5', 'HIST3', 'HIST2', 'HIST1']);
});

test('calculateStarBondEaps excludes undated Production films until a release date is set', () => {
  const asOf = utc(2026, 12, 19);

  const bond = { symbol: 'TESTB', priceCents: 5000 };
  const movies = [
    { symbol: 'HIST1', name: 'Hist 1', releaseDate: '2024-01-01', status: 'Delisted', phase: 'Delisted', grossCents: 1000000000 },
    { symbol: 'HIST2', name: 'Hist 2', releaseDate: '2024-06-01', status: 'Delisted', phase: 'Delisted', grossCents: 2000000000 },
    { symbol: 'DATED', name: 'Dated Film', releaseDate: '2027-02-12', status: 'Active', phase: 'Wrap', releasePattern: 'Wide', priceCents: 8000, grossCents: 0 },
    { symbol: 'PROD1', name: 'Prod Film 1', releaseDate: 'TBD', status: 'Active', phase: 'Production', priceCents: 4000, grossCents: 0 }
  ];

  const rows = calculateStarBondEaps(bond, movies, asOf);
  assert.deepEqual(rows.map((r) => [r.symbol, r.adjustDate]), [
    ['DATED', '2027-03-09']
  ]);
});

test('calculateStarBondEaps applies grossOverrides capped at H$250.00, ignores non-finite overrides, and respects reported gross floor', () => {
  const bond = { symbol: 'AMACK', priceCents: 6780 };
  const movies = [
    { symbol: 'ELVTN', name: 'Elevation', releaseDate: '2024-11-08', status: 'Delisted', phase: 'Delisted', grossCents: 213000000 },
    { symbol: 'CAPA4', name: 'Captain America', releaseDate: '2025-02-14', status: 'Delisted', phase: 'Delisted', grossCents: 20050000000 },
    { symbol: 'SNEKS', name: 'Sneaks', releaseDate: '2025-04-18', status: 'Delisted', phase: 'Delisted', grossCents: 85000000 },
    { symbol: 'DSRTW', name: 'Desert Warrior', releaseDate: '2025-09-20', status: 'Delisted', phase: 'Delisted', grossCents: 49000000 },
    { symbol: 'AVNG5', name: 'Avengers: Doomsday', releaseDate: '2026-12-18', status: 'Active', phase: 'Release', releasePattern: 'Wide', priceCents: 30000, grossCents: 0 },
    { symbol: 'AVNG6', name: 'Avengers: Secret Wars', releaseDate: '2027-12-17', status: 'Active', phase: 'Production', releasePattern: 'Wide', priceCents: 25000, grossCents: 0 }
  ];

  // Override AVNG5 from 250.00 -> 150.00, test cap on AVNG6 (300.00 -> 250.00)
  const rows = calculateStarBondEaps(bond, movies, utc(2026, 6, 1), { AVNG5: 15000, AVNG6: 30000 });
  assert.equal(rows[0].eapCents, Math.round((213 + 20050 + 85 + 49 + 15000) / 5));
  assert.equal(rows[1].eapCents, Math.round((20050 + 85 + 49 + 15000 + 25000) / 5));

  // Non-finite overrides are ignored
  const nonFinite = calculateStarBondEaps(bond, movies, utc(2026, 6, 1), { AVNG5: Number.NaN, AVNG6: Number.POSITIVE_INFINITY });
  assert.equal(nonFinite[0].eapCents, Math.round((213 + 20050 + 85 + 49 + 25000) / 5));

  // Reported gross acts as floor: 120M reported gross prevents override below 120.00
  const reportedMovies = [
    ...movies.slice(0, 4),
    { symbol: 'AVNG5', name: 'Avengers: Doomsday', releaseDate: '2026-12-18', status: 'Active', phase: 'Release', releasePattern: 'Wide', priceCents: 18000, grossCents: 12000000000 }
  ];
  const floored = calculateStarBondEaps(bond, reportedMovies, utc(2026, 12, 22), { AVNG5: 8000 });
  assert.equal(floored[0].tagMovies[0].minGrossCents, 12000);
  assert.equal(floored[0].tagMovies[0].grossCents, 12000);
});

test('Banker\'s rounding (round half to even) applies across helpers, gross conversion, overrides, and EAP division', () => {
  // roundHalfToEven
  assert.equal(roundHalfToEven(2.5), 2);
  assert.equal(roundHalfToEven(3.5), 4);
  assert.equal(roundHalfToEven(4.5), 4);
  assert.equal(roundHalfToEven(-2.5), -2);
  assert.equal(roundHalfToEven(-3.5), -4);
  assert.equal(roundHalfToEven(2.51), 3);
  assert.equal(roundHalfToEven(2.49), 2);

  // divideHalfToEven
  assert.equal(divideHalfToEven(10, 4), 2);   // 2.5 -> 2 (even)
  assert.equal(divideHalfToEven(14, 4), 4);   // 3.5 -> 4 (even)
  assert.equal(divideHalfToEven(-10, 4), -2); // -2.5 -> -2 (even)
  assert.equal(divideHalfToEven(-14, 4), -4); // -3.5 -> -4 (even)

  // decimalToCentsHalfToEven avoids float drift on exact .005 ties
  assert.equal(decimalToCentsHalfToEven('1.005'), 100);
  assert.equal(decimalToCentsHalfToEven('1.015'), 102);
  assert.equal(decimalToCentsHalfToEven('1.0051'), 101);
  assert.equal(decimalToCentsHalfToEven('-1.005'), -100);
  assert.equal(decimalToCentsHalfToEven('-1.015'), -102);
  assert.equal(parseCappedGrossCents('12.345'), 1234);
  assert.equal(parseCappedGrossCents('12.355'), 1236);

  // grossInMillionsCents: exact half-cent ties ($47,845,000 -> 4784.5 -> 4784; $47,855,000 -> 4785.5 -> 4786)
  assert.equal(grossInMillionsCents(4784500000), 4784);
  assert.equal(grossInMillionsCents(4785500000), 4786);

  // calculateStarBondEaps with divisor=4 exact .5 ties:
  // (1000 + 1000 + 1000 + 1002) / 4 = 4002 / 4 = 1000.5 -> 1000 (even)
  // (1000 + 1000 + 1000 + 1006) / 4 = 4006 / 4 = 1001.5 -> 1002 (even)
  const bond = { symbol: 'BNKR1', priceCents: 1000 };
  const baseMovies = [
    { symbol: 'H1', name: 'H1', releaseDate: '2024-01-01', status: 'Delisted', phase: 'Delisted', grossCents: 1000000000 },
    { symbol: 'H2', name: 'H2', releaseDate: '2024-06-01', status: 'Delisted', phase: 'Delisted', grossCents: 1000000000 },
    { symbol: 'H3', name: 'H3', releaseDate: '2025-01-01', status: 'Delisted', phase: 'Delisted', grossCents: 1000000000 }
  ];

  const evenTie = calculateStarBondEaps(bond, [
    ...baseMovies,
    { symbol: 'A1', name: 'A1', releaseDate: '2026-10-02', status: 'Active', phase: 'Wrap', releasePattern: 'Wide', priceCents: 1002, grossCents: 0 }
  ], utc(2026, 6, 1));
  assert.equal(evenTie[0].divisor, 4);
  assert.equal(evenTie[0].eapCents, 1000);

  const oddTie = calculateStarBondEaps(bond, [
    ...baseMovies,
    { symbol: 'A2', name: 'A2', releaseDate: '2026-10-02', status: 'Active', phase: 'Wrap', releasePattern: 'Wide', priceCents: 1006, grossCents: 0 }
  ], utc(2026, 6, 1));
  assert.equal(oddTie[0].divisor, 4);
  assert.equal(oddTie[0].eapCents, 1002);
});
