import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractSymbolFromUrl,
  parseGrossToCents,
  parseHsxDocument,
  parsePriceToCents
} from '../lib/hsx_parser.js';

function createMockElement({ text = '', attrs = {}, childrenBySelector = {}, stripSelectors = {} } = {}) {
  const makeNode = (currentText, stripped = {}) => ({
    textContent: currentText,
    getAttribute(name) {
      return attrs[name] ?? null;
    },
    querySelector(sel) {
      return childrenBySelector[sel] ?? null;
    },
    querySelectorAll(sel) {
      return stripped[sel] ?? childrenBySelector[sel] ?? [];
    },
    cloneNode() {
      let clonedText = currentText;
      const node = {
        get textContent() {
          return clonedText;
        },
        querySelectorAll(sel) {
          if (stripSelectors[sel]) {
            return [
              {
                remove() {
                  clonedText = stripSelectors[sel];
                }
              }
            ];
          }
          return [];
        }
      };
      return node;
    }
  });
  return makeNode(text);
}

function createMockDoc({ title = '', priceText = '', priceTextWithoutSpans = null, tablePairs = [], credits = [] } = {}) {
  const h1 = title !== null ? createMockElement({ text: title }) : null;
  const priceEl = priceText !== null
    ? createMockElement({
        text: priceText,
        stripSelectors: priceTextWithoutSpans !== null ? { span: priceTextWithoutSpans } : {}
      })
    : null;

  const tdNodes = [];
  for (const [k, v] of tablePairs) {
    tdNodes.push(createMockElement({ text: k }), createMockElement({ text: v }));
  }

  const liNodes = credits.map((c) =>
    createMockElement({
      text: c.fullText ?? '',
      stripSelectors: c.metaText !== undefined ? { a: c.metaText } : {},
      childrenBySelector: {
        'a[href*="/security/view/"]': c.href ? createMockElement({ attrs: { href: c.href } }) : null,
        strong: c.dateText !== undefined ? createMockElement({ text: c.dateText }) : null
      }
    })
  );

  return {
    querySelector(sel) {
      if (sel === '#security-info h1') return h1;
      if (sel === '.security_summary p.value') return priceEl;
      return null;
    },
    querySelectorAll(sel) {
      if (sel === 'div.data_column table tr td') return tdNodes;
      if (sel === '#credits ul li') return liNodes;
      return [];
    }
  };
}

test('extractSymbolFromUrl parses valid HSX security URLs and rejects other URLs', () => {
  assert.equal(extractSymbolFromUrl('https://www.hsx.com/security/view/amack'), 'AMACK');
  assert.equal(extractSymbolFromUrl('http://hsx.com/security/view/AVNG5?tab=summary#top'), 'AVNG5');
  assert.equal(extractSymbolFromUrl('https://www.hsx.com/security/view/A.B_C-1'), 'A.B_C-1');
  assert.equal(extractSymbolFromUrl('https://www.hsx.com/portfolio/'), null);
  assert.equal(extractSymbolFromUrl('https://example.com/security/view/AMACK'), null);
  assert.equal(extractSymbolFromUrl(''), null);
  assert.equal(extractSymbolFromUrl(null), null);
});

test('parsePriceToCents parses HSX currency tokens and ignores trailing noise', () => {
  assert.equal(parsePriceToCents('H$67.80'), 6780);
  assert.equal(parsePriceToCents('H$1,234.56 +12.34'), 123456);
  assert.equal(parsePriceToCents('$0.01'), 1);
  assert.equal(parsePriceToCents('45.5'), 4550);
  assert.equal(parsePriceToCents('-12.30'), -1230);
  assert.equal(parsePriceToCents('H$1.005'), 100);
  assert.equal(parsePriceToCents('H$1.015'), 102);
  assert.equal(parsePriceToCents('N/A'), 0);
  assert.equal(parsePriceToCents(''), 0);
  assert.equal(parsePriceToCents(null), 0);
});

test('parseGrossToCents parses reported dollar grosses and handles empty/N/A markers', () => {
  assert.equal(parseGrossToCents('$207,290,000'), 20729000000);
  assert.equal(parseGrossToCents('$0'), 0);
  assert.equal(parseGrossToCents('N/A'), 0);
  assert.equal(parseGrossToCents('n/a'), 0);
  assert.equal(parseGrossToCents('-'), 0);
  assert.equal(parseGrossToCents(''), 0);
  assert.equal(parseGrossToCents(null), 0);
});

test('parseHsxDocument extracts StarBond metadata, strips price spans, and deduplicates credits excluding self', () => {
  const doc = createMockDoc({
    title: '  Anthony   Mackie  ',
    priceText: 'H$67.80 +1.25 (+1.88%)',
    priceTextWithoutSpans: 'H$67.80',
    tablePairs: [
      ['TAG:', 'H$52.40'],
      ['Status:', 'Active'],
      ['Phase:', 'Trading'],
      ['Unknown Field:', 'Ignored']
    ],
    credits: [
      { href: '/security/view/avng5', dateText: 'Dec 18, 2026', fullText: 'Avengers Dec 18, 2026', metaText: 'Dec 18, 2026' },
      { href: '/security/view/AVNG5', dateText: 'Dec 18, 2026', fullText: 'Duplicate', metaText: 'Dup' },
      { href: '/security/view/AMACK', dateText: '2026', fullText: 'Self link', metaText: 'Self' },
      { href: '/portfolio/view', dateText: '2026', fullText: 'Non-security link', metaText: 'Ignore' },
      { href: '/security/view/elvtn', dateText: 'Nov 8, 2024', fullText: 'Elevation Nov 8, 2024', metaText: 'Nov 8, 2024' }
    ]
  });

  const parsed = parseHsxDocument(doc, 'amack');
  assert.equal(parsed.symbol, 'AMACK');
  assert.equal(parsed.name, 'Anthony Mackie');
  assert.equal(parsed.priceCents, 6780);
  assert.equal(parsed.isStarBond, true);
  assert.equal(parsed.tag, 'H$52.40');
  assert.equal(parsed.status, 'Active');
  assert.equal(parsed.phase, 'Trading');
  assert.deepEqual(parsed.attachedSymbols, ['AVNG5', 'ELVTN']);
  assert.deepEqual(parsed.credits, [
    { symbol: 'AVNG5', dateText: 'Dec 18, 2026', metaText: 'Dec 18, 2026' },
    { symbol: 'ELVTN', dateText: 'Nov 8, 2024', metaText: 'Nov 8, 2024' }
  ]);
});

test('parseHsxDocument extracts MovieStock fields and returns null on missing or Error titles', () => {
  const movieDoc = createMockDoc({
    title: 'Captain America: Brave New World',
    priceText: 'H$200.50',
    priceTextWithoutSpans: 'H$200.50',
    tablePairs: [
      ['Gross:', '$200,500,000'],
      ['Phase:', 'Delisted'],
      ['Status:', 'Delisted'],
      ['Theaters:', '4,105'],
      ['Release Date:', 'Feb 14, 2025'],
      ['Release Pattern:', 'Wide'],
      ['Delist Date:', 'Mar 10, 2025']
    ]
  });

  const movie = parseHsxDocument(movieDoc, 'capa4');
  assert.equal(movie.isStarBond, false);
  assert.equal(movie.grossCents, 20050000000);
  assert.equal(movie.theaters, '4,105');
  assert.equal(movie.releaseDate, 'Feb 14, 2025');
  assert.equal(movie.releasePattern, 'Wide');
  assert.equal(movie.delistDate, 'Mar 10, 2025');

  assert.equal(parseHsxDocument(createMockDoc({ title: null }), 'BAD1'), null);
  assert.equal(parseHsxDocument(createMockDoc({ title: 'Error' }), 'BAD2'), null);
});
