import { extractSymbolFromUrl, parseHsxHtml } from './lib/hsx_parser.js';
import { fetchSecurity, getCachedSecurity } from './lib/hsx_client.js';
import { calculateStarBondEaps, formatMoney, formatSignedMoney, hasUpcomingReleaseCredits, isValidHistoricalTagMovie, MAX_TAG_SIZE } from './lib/eap_engine.js';

const statusCard = document.getElementById('status-card');
const bondHeader = document.getElementById('bond-header');
const calcBar = document.getElementById('calc-bar');
const calcBtn = document.getElementById('calc-btn');
const progressBox = document.getElementById('progress-box');
const progressLabel = document.getElementById('progress-label');
const progressFill = document.getElementById('progress-fill');
const resultsSection = document.getElementById('results-section');
const eapTbody = document.getElementById('eap-tbody');
const tagSection = document.getElementById('tag-section');
const tagTitle = document.getElementById('tag-title');
const tagTbody = document.getElementById('tag-tbody');
const tagSummary = document.getElementById('tag-summary');
const gainSection = document.getElementById('gain-section');
const gainTitle = document.getElementById('gain-title');
const gainDesc = document.getElementById('gain-desc');
const gainAmount = document.getElementById('gain-amount');
const refreshBtn = document.getElementById('refresh-btn');
const autoCalcToggle = document.getElementById('auto-calc-toggle');

const MAX_BOND_SHARES = 25000;
const AUTO_CALC_KEY = 'autoCalculateEap';

let currentRows = [];
let selectedIndex = 0;
let activeRunId = 0;
let currentBond = null;
let currentMovies = [];
let grossOverrides = {};
let editingSymbol = null;
let autoCalcEnabled = false;
let autoCalcTimer = null;

function t(key, ...subs) {
  return chrome.i18n.getMessage(key, subs.map(String)) || key;
}

function applyTranslations() {
  document.querySelectorAll('[data-i18n]').forEach((el) => {
    el.textContent = t(el.dataset.i18n);
  });
  document.querySelectorAll('[data-i18n-title]').forEach((el) => {
    el.title = t(el.dataset.i18nTitle);
  });
}

function showStatus(msg) {
  statusCard.textContent = msg;
  statusCard.classList.remove('hidden');
}

function hideStatus() {
  statusCard.classList.add('hidden');
}

function clearResults() {
  if (autoCalcTimer) {
    clearTimeout(autoCalcTimer);
    autoCalcTimer = null;
  }
  bondHeader.classList.add('hidden');
  calcBar.classList.add('hidden');
  progressBox.classList.add('hidden');
  resultsSection.classList.add('hidden');
  tagSection.classList.add('hidden');
  gainSection.classList.add('hidden');
  refreshBtn.classList.add('hidden');
  eapTbody.replaceChildren();
  tagTbody.replaceChildren();
  currentRows = [];
  selectedIndex = 0;
  currentBond = null;
  currentMovies = [];
  grossOverrides = {};
  editingSymbol = null;
}

function clampMoneyInput(raw) {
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
  if (Number.isFinite(num) && num > 250) return '250.00';
  return cleaned;
}

function parseCappedGrossCents(raw, minCents = 0) {
  const num = Number.parseFloat(String(raw || '').trim());
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.min(25000, Math.max(minCents, Math.round(num * 100)));
}

function recalculateWithOverrides() {
  if (!currentBond) return;
  const rows = calculateStarBondEaps(currentBond, currentMovies, undefined, grossOverrides);
  if (selectedIndex >= rows.length) selectedIndex = Math.max(0, rows.length - 1);
  renderBondHeader(currentBond, rows);
  renderRows(rows);
}

function setProgress(checked, historicalCount, maxTag, sym) {
  progressBox.classList.remove('hidden');
  const pct = Math.min(100, Math.round(((historicalCount + 0.5) / maxTag) * 100));
  progressLabel.textContent = sym
    ? t('progressChecking', sym, checked, historicalCount, maxTag)
    : t('progressChecked', checked, historicalCount, maxTag);
  progressFill.style.width = `${pct}%`;
}

function renderBondHeader(bond, rows) {
  bondHeader.replaceChildren();

  const titleRow = document.createElement('div');
  titleRow.className = 'bond-title';

  const left = document.createElement('div');
  const symEl = document.createElement('span');
  symEl.className = 'bond-sym';
  symEl.textContent = bond.symbol;
  const nameEl = document.createElement('span');
  nameEl.className = 'bond-name';
  nameEl.textContent = ` ${bond.name}`;
  left.append(symEl, nameEl);

  const priceEl = document.createElement('span');
  priceEl.className = 'price-val';
  priceEl.textContent = `H$${formatMoney(bond.priceCents)}`;

  titleRow.append(left, priceEl);

  const meta = document.createElement('div');
  meta.className = 'bond-meta';
  const groups = [t('metaTag', bond.tag)];
  if (rows) groups.push(t(rows.length === 1 ? 'metaAdjustSingular' : 'metaAdjustPlural', rows.length));
  groups.forEach((txt, idx) => {
    const span = document.createElement('span');
    span.className = 'meta-group';
    span.textContent = idx < groups.length - 1 ? `${txt} •` : txt;
    meta.appendChild(span);
  });

  bondHeader.append(titleRow, meta);
  bondHeader.classList.remove('hidden');
}

function formatGroupedMoney(cents) {
  return (Math.abs(cents) / 100).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
}

function renderPotentialGain(row) {
  if (!row || !row.isFirst || !currentBond) {
    gainSection.classList.add('hidden');
    return;
  }

  const priceCents = currentBond.priceCents || 0;
  const isLong = row.eapCents >= priceCents;
  const posLabel = t(isLong ? 'positionLong' : 'positionShort');
  const sharesStr = MAX_BOND_SHARES.toLocaleString('en-US');
  const gainCents = Math.abs(row.eapCents - priceCents) * MAX_BOND_SHARES;

  gainTitle.textContent = t('potentialGainHeading', row.symbol);

  const template = t('potentialGainDesc', '\u0001', '\u0002', sharesStr);
  gainDesc.replaceChildren();
  for (const part of template.split(/(\u0001|\u0002)/)) {
    if (part === '\u0001') {
      const strongSym = document.createElement('strong');
      strongSym.className = 'bond-sym-sm';
      strongSym.textContent = currentBond.symbol;
      gainDesc.appendChild(strongSym);
    } else if (part === '\u0002') {
      const strongPos = document.createElement('strong');
      strongPos.className = isLong ? 'position-long' : 'position-short';
      strongPos.textContent = posLabel;
      gainDesc.appendChild(strongPos);
    } else if (part) {
      gainDesc.appendChild(document.createTextNode(part));
    }
  }

  gainAmount.textContent = `H$${formatGroupedMoney(gainCents)}`;
  gainSection.classList.remove('hidden');
}

function renderTagDetails(row) {
  if (!row) {
    tagSection.classList.add('hidden');
    gainSection.classList.add('hidden');
    return;
  }

  tagTitle.textContent = t('tagForHeading', row.symbol, row.adjustDate);
  tagTbody.replaceChildren();

  row.tagMovies.forEach((m, idx) => {
    const tr = document.createElement('tr');
    const tdSym = document.createElement('td');
    const symSpan = document.createElement('span');
    symSpan.className = 'movie-sym';
    symSpan.textContent = m.symbol;
    tdSym.appendChild(symSpan);

    const isAdjustingMovie = idx === 0;
    const minGrossCents = m.minGrossCents || 0;
    const canEdit = isAdjustingMovie && minGrossCents < 25000;
    if (isAdjustingMovie) {
      const estSpan = document.createElement('span');
      estSpan.className = 'est-tag';
      estSpan.textContent = t('estBadge');
      tdSym.appendChild(estSpan);
    }

    const tdGross = document.createElement('td');
    tdGross.className = 'num';

    if (canEdit && editingSymbol === m.symbol) {
      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'gross-edit-input';
      input.inputMode = 'decimal';
      input.value = formatMoney(m.grossCents);
      input.addEventListener('input', () => {
        input.value = clampMoneyInput(input.value);
      });

      const commitEdit = () => {
        const cents = parseCappedGrossCents(input.value, minGrossCents);
        if (cents === null) return;
        grossOverrides[m.symbol] = cents;
        editingSymbol = null;
        recalculateWithOverrides();
      };

      const cancelEdit = () => {
        editingSymbol = null;
        renderTagDetails(currentRows[selectedIndex]);
      };

      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') commitEdit();
        if (e.key === 'Escape') cancelEdit();
      });

      tdGross.appendChild(input);
      tr.append(tdSym, tdGross);
      tagTbody.appendChild(tr);

      const actionTr = document.createElement('tr');
      actionTr.className = 'tag-edit-actions-row';
      const actionTd = document.createElement('td');
      actionTd.colSpan = 2;
      const actions = document.createElement('div');
      actions.className = 'tag-edit-actions';

      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'btn btn-sm';
      cancelBtn.textContent = t('cancelBtn');
      cancelBtn.addEventListener('click', cancelEdit);

      const recalcBtn = document.createElement('button');
      recalcBtn.type = 'button';
      recalcBtn.className = 'btn btn-primary btn-sm';
      recalcBtn.textContent = t('recalculateBtn');
      recalcBtn.addEventListener('click', commitEdit);

      actions.append(cancelBtn, recalcBtn);
      actionTd.appendChild(actions);
      actionTr.appendChild(actionTd);
      tagTbody.appendChild(actionTr);

      queueMicrotask(() => {
        input.focus();
        input.select();
      });
      return;
    }

    if (canEdit) {
      const isOverridden = Object.hasOwn(grossOverrides, m.symbol);
      const actionLink = document.createElement('button');
      actionLink.type = 'button';
      actionLink.className = 'link-btn';
      actionLink.textContent = t(isOverridden ? 'resetGrossLink' : 'editGrossLink');
      actionLink.addEventListener('click', () => {
        if (isOverridden) {
          delete grossOverrides[m.symbol];
          editingSymbol = null;
          recalculateWithOverrides();
        } else {
          editingSymbol = m.symbol;
          renderTagDetails(currentRows[selectedIndex]);
        }
      });
      tdGross.appendChild(actionLink);
    }

    const grossSpan = document.createElement('span');
    grossSpan.textContent = formatMoney(m.grossCents);
    tdGross.appendChild(grossSpan);

    tr.append(tdSym, tdGross);
    tagTbody.appendChild(tr);
  });

  tagSummary.replaceChildren();
  const topRow = document.createElement('div');
  topRow.className = 'tag-summary-row';
  const s1 = document.createElement('span');
  s1.textContent = t('tagTotal', formatMoney(row.totalGrossCents), row.divisor);
  const s2 = document.createElement('span');
  s2.className = 'tag-eap-val';
  s2.textContent = t('tagEapValue', formatMoney(row.eapCents));
  topRow.append(s1, s2);

  const baseRow = document.createElement('div');
  baseRow.className = 'tag-baseline';
  const baseLbl = t(row.isFirst ? 'tagBaselineCurrent' : 'tagBaselinePrior');
  baseRow.textContent = t('tagBaselineEquation', formatMoney(row.eapCents), formatMoney(row.prevPriceCents), baseLbl, formatSignedMoney(row.changeCents));

  tagSummary.append(topRow, baseRow);

  tagSection.classList.remove('hidden');
  renderPotentialGain(row);
}

function renderRows(rows) {
  currentRows = rows;
  eapTbody.replaceChildren();

  if (rows.length === 0) {
    resultsSection.classList.add('hidden');
    tagSection.classList.add('hidden');
    gainSection.classList.add('hidden');
    refreshBtn.classList.add('hidden');
    showStatus(t('noUpcomingMovies'));
    return;
  }

  hideStatus();
  resultsSection.classList.remove('hidden');
  refreshBtn.classList.remove('hidden');

  rows.forEach((row, idx) => {
    const tr = document.createElement('tr');
    tr.className = `eap-row${idx === selectedIndex ? ' selected' : ''}`;
    tr.addEventListener('click', () => {
      selectedIndex = idx;
      editingSymbol = null;
      eapTbody.querySelectorAll('.eap-row').forEach((el, i) => {
        el.classList.toggle('selected', i === selectedIndex);
      });
      renderTagDetails(currentRows[selectedIndex]);
    });

    const tdDate = document.createElement('td');
    tdDate.textContent = row.adjustDate;

    const tdMovie = document.createElement('td');
    const symEl = document.createElement('span');
    symEl.className = 'movie-sym';
    symEl.textContent = row.symbol;
    const nameEl = document.createElement('span');
    nameEl.className = 'movie-name';
    nameEl.textContent = row.movieName;
    tdMovie.append(symEl, nameEl);

    const tdEap = document.createElement('td');
    tdEap.className = 'num';
    tdEap.textContent = formatMoney(row.eapCents);

    const cls = row.changeCents > 0 ? 'pos' : row.changeCents < 0 ? 'neg' : 'neu';
    const tdChg = document.createElement('td');
    tdChg.className = `num ${cls}`;
    tdChg.textContent = formatSignedMoney(row.changeCents);

    tr.append(tdDate, tdMovie, tdEap, tdChg);
    eapTbody.appendChild(tr);
  });

  renderTagDetails(rows[selectedIndex]);
}

async function readActiveTabHtml(tabId) {
  const [{ result }] = await chrome.scripting.executeScript({
    target: { tabId },
    func: () => document.documentElement.outerHTML
  });
  return result;
}

async function inspectActiveTab() {
  const runId = ++activeRunId;
  clearResults();

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const symbol = extractSymbolFromUrl(tab?.url);

  if (!tab || !symbol) {
    refreshBtn.disabled = true;
    showStatus(t('promptNavigate'));
    return;
  }

  let bond = null;
  try {
    const html = await readActiveTabHtml(tab.id);
    bond = parseHsxHtml(html, symbol);
  } catch (err) {
    refreshBtn.disabled = true;
    showStatus(t('domReadError', err.message));
    return;
  }

  if (runId !== activeRunId) return;

  if (!bond || !bond.isStarBond) {
    refreshBtn.disabled = true;
    showStatus(t('notStarBond', symbol));
    return;
  }

  currentBond = bond;
  refreshBtn.disabled = false;
  renderBondHeader(bond, null);

  const cachedBySymbol = {};
  await Promise.all(
    bond.attachedSymbols.map(async (sym) => {
      const c = await getCachedSecurity(sym);
      if (c) cachedBySymbol[sym] = c;
    })
  );
  if (runId !== activeRunId) return;

  if (bond.attachedSymbols.length === 0 || !hasUpcomingReleaseCredits(bond.credits, undefined, cachedBySymbol)) {
    showStatus(t('noUpcomingMovies'));
    return;
  }

  hideStatus();
  if (autoCalcEnabled) {
    autoCalcTimer = setTimeout(() => {
      autoCalcTimer = null;
      if (runId === activeRunId) {
        calculateForCurrentBond({ forceRefresh: false });
      }
    }, 250);
  } else {
    calcBar.classList.remove('hidden');
    calcBtn.disabled = false;
  }
}

async function calculateForCurrentBond({ forceRefresh = false } = {}) {
  const bond = currentBond;
  if (!bond) return;

  const runId = ++activeRunId;
  calcBar.classList.add('hidden');
  resultsSection.classList.add('hidden');
  tagSection.classList.add('hidden');
  refreshBtn.disabled = true;
  hideStatus();

  const total = bond.attachedSymbols.length;
  const movies = [];
  let historicalCount = 0;
  for (let i = 0; i < total; i++) {
    if (runId !== activeRunId) return;
    const mSym = bond.attachedSymbols[i];
    setProgress(i + 1, historicalCount, MAX_TAG_SIZE, mSym);
    try {
      const mData = await fetchSecurity(mSym, { forceRefresh });
      if (mData) {
        movies.push(mData);
        if (isValidHistoricalTagMovie(mData)) {
          historicalCount += 1;
          if (historicalCount >= MAX_TAG_SIZE) break;
        }
      }
    } catch (err) {
      showStatus(err.message);
      break;
    }
  }

  if (runId !== activeRunId) return;
  progressBox.classList.add('hidden');
  refreshBtn.disabled = false;

  currentMovies = movies;
  grossOverrides = {};
  editingSymbol = null;
  selectedIndex = 0;

  const rows = calculateStarBondEaps(bond, movies, undefined, grossOverrides);
  renderBondHeader(bond, rows);
  renderRows(rows);
}

calcBtn.addEventListener('click', () => {
  calculateForCurrentBond({ forceRefresh: false });
});

refreshBtn.addEventListener('click', () => {
  calculateForCurrentBond({ forceRefresh: true });
});

autoCalcToggle.addEventListener('change', async () => {
  autoCalcEnabled = autoCalcToggle.checked;
  await chrome.storage.local.set({ [AUTO_CALC_KEY]: autoCalcEnabled });
  if (autoCalcEnabled && currentBond && !calcBar.classList.contains('hidden')) {
    calculateForCurrentBond({ forceRefresh: false });
  }
});

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type === 'TAB_UPDATED') {
    applyTranslations();
    inspectActiveTab();
  }
});

async function init() {
  applyTranslations();
  const stored = await chrome.storage.local.get(AUTO_CALC_KEY);
  autoCalcEnabled = Boolean(stored[AUTO_CALC_KEY]);
  autoCalcToggle.checked = autoCalcEnabled;
  inspectActiveTab();
}

init();
