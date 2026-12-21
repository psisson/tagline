import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateStarBondEaps,
  cashOutDateFor,
  formatIsoDate,
  hasExactReleaseDate,
  hasUpcomingReleaseCredits,
  isMarketHoliday,
  parseReleaseDate,
  tagGrossCents
} from '../lib/eap_engine.js';

function utc(y, m, d) {
  return new Date(Date.UTC(y, m - 1, d));
}

test('parseReleaseDate and hasExactReleaseDate handle ISO, US, named, and vague dates', () => {
  assert.equal(formatIsoDate(parseReleaseDate('2026-12-25')), '2026-12-25');
  assert.equal(formatIsoDate(parseReleaseDate('11/13/2026')), '2026-11-13');
  assert.equal(formatIsoDate(parseReleaseDate('Nov 13, 2026')), '2026-11-13');
  assert.equal(parseReleaseDate('TBD'), null);
  assert.equal(parseReleaseDate('N/A'), null);

  assert.equal(hasExactReleaseDate('2026-12-25'), true);
  assert.equal(hasExactReleaseDate('Nov 13, 2026'), true);
  assert.equal(hasExactReleaseDate('2026'), false);
  assert.equal(hasExactReleaseDate('Fall 2026'), false);
});

test('cashOutDateFor applies 4-week wide / 12-week limited rules and shifts US market holidays', () => {
  // Memorial Day 2026 is Monday 2026-05-25; wide release on 2026-05-01 cashes out 4 weeks later on 2026-05-25 -> shifts to Tue 2026-05-26
  const wideMovie = {
    symbol: 'WIDE1',
    releaseDate: '2026-05-01',
    releasePattern: 'Wide',
    priceCents: 5000
  };
  assert.equal(isMarketHoliday(utc(2026, 5, 25)), true);
  assert.equal(formatIsoDate(cashOutDateFor(wideMovie, utc(2026, 4, 1))), '2026-05-26');

  // Limited release: 12 weeks (release_friday + 77d + 3d = 2026-07-20)
  const limitedMovie = {
    symbol: 'LIM1',
    releaseDate: '2026-05-01',
    releasePattern: 'Limited',
    priceCents: 500
  };
  assert.equal(formatIsoDate(cashOutDateFor(limitedMovie, utc(2026, 4, 1))), '2026-07-20');
});

test('tagGrossCents caps at H$250.00 and converts delisted dollar grosses to H$1M units', () => {
  const activeHigh = { symbol: 'BIG1', priceCents: 30037, grossCents: 0, status: 'Active', phase: 'Wrap' };
  assert.equal(tagGrossCents(activeHigh), 25000);

  const delistedHigh = { symbol: 'OLD1', priceCents: 0, grossCents: 4784519500, status: 'Delisted', phase: 'Delisted' };
  assert.equal(tagGrossCents(delistedHigh), 4785);
});

test('calculateStarBondEaps chains EAPs chronologically with min-3/max-5 divisor and H$250 cap', () => {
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
  assert.equal(rows[0].prevPriceCents, 6780);
  assert.equal(rows[0].eapCents, 9079);
  assert.equal(rows[0].changeCents, 2299);

  // Row 2: drops ELVTN (213), adds AVNG6 (25000) -> 70184 / 5 = 14037 (H$140.37), vs prior EAP 90.79 -> +49.58
  assert.equal(rows[1].symbol, 'AVNG6');
  assert.equal(rows[1].isFirst, false);
  assert.equal(rows[1].prevPriceCents, 9079);
  assert.equal(rows[1].eapCents, 14037);
  assert.equal(rows[1].changeCents, 4958);
});

test('hasUpcomingReleaseCredits ignores vague/undated credits and cached delisted or undated films', () => {
  const asOf = utc(2026, 6, 1);
  assert.equal(hasUpcomingReleaseCredits([{ symbol: 'VAG1', dateText: '2026' }], asOf), false);
  assert.equal(hasUpcomingReleaseCredits([{ symbol: 'NODATE1', dateText: '' }], asOf), false);
  assert.equal(hasUpcomingReleaseCredits([{ symbol: 'OLD1', dateText: '2024-01-01' }], asOf), false);
  assert.equal(hasUpcomingReleaseCredits([{ symbol: 'FUT1', dateText: '2026-12-18' }], asOf), true);

  const cached = {
    OLDW1: { symbol: 'OLDW1', releaseDate: '2026-04-01', releasePattern: 'Wide', status: 'Delisted', phase: 'Delisted', grossCents: 100000000 },
    SING3: { symbol: 'SING3', releaseDate: '', status: 'Active', phase: 'Production', priceCents: 1200 }
  };
  assert.equal(hasUpcomingReleaseCredits([{ symbol: 'OLDW1', dateText: '2026-04-01' }], asOf, cached), false);
  assert.equal(hasUpcomingReleaseCredits([{ symbol: 'SING3', dateText: '' }], asOf, cached), false);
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

test('calculateStarBondEaps applies grossOverrides capped at H$250.00 across downstream TAG windows', () => {
  const bond = { symbol: 'AMACK', priceCents: 6780 };
  const movies = [
    { symbol: 'ELVTN', name: 'Elevation', releaseDate: '2024-11-08', status: 'Delisted', phase: 'Delisted', grossCents: 213000000 },
    { symbol: 'CAPA4', name: 'Captain America', releaseDate: '2025-02-14', status: 'Delisted', phase: 'Delisted', grossCents: 20050000000 },
    { symbol: 'SNEKS', name: 'Sneaks', releaseDate: '2025-04-18', status: 'Delisted', phase: 'Delisted', grossCents: 85000000 },
    { symbol: 'DSRTW', name: 'Desert Warrior', releaseDate: '2025-09-20', status: 'Delisted', phase: 'Delisted', grossCents: 49000000 },
    { symbol: 'AVNG5', name: 'Avengers: Doomsday', releaseDate: '2026-12-18', status: 'Active', phase: 'Release', releasePattern: 'Wide', priceCents: 30000, grossCents: 0 },
    { symbol: 'AVNG6', name: 'Avengers: Secret Wars', releaseDate: '2027-12-17', status: 'Active', phase: 'Production', releasePattern: 'Wide', priceCents: 25000, grossCents: 0 }
  ];

  // Override AVNG5 from 250.00 -> 150.00, and test cap on AVNG6 (300.00 -> 250.00)
  const rows = calculateStarBondEaps(bond, movies, utc(2026, 6, 1), { AVNG5: 15000, AVNG6: 30000 });
  assert.equal(rows[0].eapCents, Math.round((213 + 20050 + 85 + 49 + 15000) / 5));
  assert.equal(rows[1].eapCents, Math.round((20050 + 85 + 49 + 15000 + 25000) / 5));

  // Reported gross acts as floor: 120M reported gross prevents override below 120.00
  const reportedMovies = [
    ...movies.slice(0, 4),
    { symbol: 'AVNG5', name: 'Avengers: Doomsday', releaseDate: '2026-12-18', status: 'Active', phase: 'Release', releasePattern: 'Wide', priceCents: 18000, grossCents: 12000000000 }
  ];
  const floored = calculateStarBondEaps(bond, reportedMovies, utc(2026, 12, 22), { AVNG5: 8000 });
  assert.equal(floored[0].tagMovies[0].minGrossCents, 12000);
  assert.equal(floored[0].tagMovies[0].grossCents, 12000);
});
