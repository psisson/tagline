const COLUMN_MAP = {
  tag: 'tag',
  gross: 'gross',
  phase: 'phase',
  status: 'status',
  theaters: 'theaters',
  delistdate: 'delistDate',
  releasedate: 'releaseDate',
  releasepattern: 'releasePattern'
};

export function extractSymbolFromUrl(url) {
  if (!url) return null;
  const match = String(url).match(/https?:\/\/(?:www\.)?hsx\.com\/security\/view\/([A-Za-z0-9._-]+)/i);
  return match ? match[1].toUpperCase() : null;
}

export function parsePriceToCents(raw) {
  if (raw == null) return 0;
  const str = String(raw).trim();
  const tokenMatch = str.match(/H?\$\s*([+-]?\d[\d,]*(?:\.\d+)?)/i) || str.match(/([+-]?\d[\d,]*(?:\.\d+)?)/);
  if (!tokenMatch) return 0;
  const num = Number.parseFloat(tokenMatch[1].replace(/,/g, ''));
  return Number.isFinite(num) ? Math.round(num * 100) : 0;
}

export function parseGrossToCents(raw) {
  if (raw == null) return 0;
  const str = String(raw).trim();
  if (!str || /^n\/?a$/i.test(str) || str === '-') return 0;
  const cleaned = str.replace(/[^0-9.-]/g, '');
  if (!cleaned) return 0;
  const num = Number.parseFloat(cleaned);
  return Number.isFinite(num) ? Math.round(num * 100) : 0;
}

function nodeValue(td) {
  const clone = td.cloneNode(true);
  clone.querySelectorAll('span').forEach((s) => s.remove());
  return clone.textContent.replace(/\s+/g, ' ').trim();
}

export function parseHsxHtml(html, symbol) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  return parseHsxDocument(doc, symbol);
}

export function parseHsxDocument(doc, symbol) {
  const cleanSymbol = String(symbol || '').trim().toUpperCase();
  const nameEl = doc.querySelector('#security-info h1');
  const name = nameEl ? nameEl.textContent.replace(/\s+/g, ' ').trim() : '';
  if (!name || /^error$/i.test(name)) return null;

  const priceEl = doc.querySelector('.security_summary p.value');
  const priceCents = parsePriceToCents(priceEl ? nodeValue(priceEl) : '0');

  const data = {
    symbol: cleanSymbol,
    name,
    priceCents,
    isStarBond: false,
    tag: null,
    grossCents: 0,
    phase: '',
    status: '',
    theaters: '',
    delistDate: '',
    releaseDate: '',
    releasePattern: '',
    attachedSymbols: [],
    credits: []
  };

  const cells = Array.from(doc.querySelectorAll('div.data_column table tr td'));
  for (let i = 0; i + 1 < cells.length; i += 2) {
    const key = cells[i].textContent.toLowerCase().replace(/[^a-z]/g, '');
    const attr = COLUMN_MAP[key];
    if (!attr) continue;
    const val = cells[i + 1].textContent.replace(/\s+/g, ' ').trim();

    if (attr === 'tag') {
      data.isStarBond = true;
      data.tag = val;
    } else if (attr === 'gross') {
      data.grossCents = parseGrossToCents(val);
    } else {
      data[attr] = val;
    }
  }

  const seen = new Set();
  doc.querySelectorAll('#credits ul li').forEach((li) => {
    const a = li.querySelector('a[href*="/security/view/"]');
    if (!a) return;
    const href = a.getAttribute('href') || '';
    const m = href.match(/\/security\/view\/([A-Za-z0-9._-]+)/i);
    if (!m) return;
    const sym = m[1].toUpperCase();
    if (!seen.has(sym) && sym !== cleanSymbol) {
      seen.add(sym);
      const strongEl = li.querySelector('strong');
      const dateText = strongEl ? strongEl.textContent.replace(/\s+/g, ' ').trim() : '';
      const metaClone = li.cloneNode(true);
      metaClone.querySelectorAll('a').forEach((el) => el.remove());
      const metaText = metaClone.textContent.replace(/\s+/g, ' ').trim();
      data.attachedSymbols.push(sym);
      data.credits.push({ symbol: sym, dateText, metaText });
    }
  });

  return data;
}
