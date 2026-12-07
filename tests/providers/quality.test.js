// Data quality (2026-12): per-block provenance, staleness, explicit capital fallback, null-not-0, no double counting.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateMarketData } from '../../src/providers/market-contract.js';
import { marketDataFromSnapshot, composeMarketData } from '../../src/providers/resolve.js';
import { snapshotEntryToMarketData } from '../../src/providers/snapshot.js';
import { apifySnapshotEntryToMarketData } from '../../src/providers/apify-snapshot.js';
import { estimateBudget, applyEstimatedBudget } from '../../src/providers/budget.js';
import { buildSummaryRow } from '../../src/providers/summary.js';
import {
  ensureProvenance, applyStaleness, isStale, capitalFallbackOf, provenanceGroups, referencePeriodEnd, STALENESS_RULES, CAPITAL_SCENARIO_LABEL_KA,
} from '../../src/providers/quality.js';
import { MARKET_WARNING_LABELS_KA } from '../../src/providers/index.js';
import { livingDeduction, livingRemainder, marketNotes, rankingFlags, sourceDatesText } from '../../src/ui/market.js';
import { computeChain, chainRows } from '../../src/ui/chain.js';
import userSnapshot from '../../src/data/market-snapshot.json' with { type: 'json' };
import apifySnapshot from '../../src/data/market-apify-snapshot.json' with { type: 'json' };
import liveSnapshot from '../../src/data/market-live-snapshot.json' with { type: 'json' };

const BLOCKS = ['rent', 'utilities', 'groceries', 'restaurants', 'indices', 'budget'];
const day = (s) => Date.parse(`${s}T12:00:00Z`);
const valued = (md) => BLOCKS.filter((k) => md[k] && ['fresh', 'cached', 'stale', 'partial', 'manual'].includes(md[k].status));

test('provenance: every block with a value has its own { id, retrievedAt, referencePeriod }; budget date ≠ price date is explicit', () => {
  const md = marketDataFromSnapshot(userSnapshot, 'AT-VIENNA', 'EUR', { apifySnapshot });
  assert.ok(validateMarketData(md).ok, validateMarketData(md).errors.join());
  for (const k of valued(md)) {
    assert.ok(md[k].provenance, k);
    assert.match(md[k].provenance.retrievedAt, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok('referencePeriod' in md[k].provenance);
  }
  assert.equal(md.rent.provenance.id, 'numbeo-apify-snapshot');
  assert.equal(md.budget.provenance.id, 'numbeo-user-snapshot', 'budget only exists in the user snapshot');
  assert.equal(md.budget.provenance.retrievedAt, String(userSnapshot.source.retrievedAt).slice(0, 10));
  assert.notEqual(md.budget.provenance.retrievedAt, md.rent.provenance.retrievedAt);
  const groups = provenanceGroups(md);
  assert.ok(groups.length >= 2);
  assert.match(sourceDatesText(md), /თვიური ხარჯი: Numbeo, შენახული ასლი, 31\.10\.2026/);
  // estimated budget: own id, date = the older of index and NYC reference
  const tokyo = marketDataFromSnapshot(userSnapshot, 'JP-TOKYO', 'USD', { apifySnapshot });
  assert.equal(tokyo.budget.provenance.id, 'numbeo-index-estimate');
  assert.equal(tokyo.budget.provenance.retrievedAt, [tokyo.indices.provenance.retrievedAt, String(userSnapshot.source.retrievedAt).slice(0, 10)].sort()[0]);
});

test('legacy entries (old KV / market-live-snapshot.json) get provenance restored; budget from the user snapshot date', () => {
  for (const [key, e] of Object.entries(liveSnapshot.entries)) {
    const md = ensureProvenance(e, { userSnapshotDate: userSnapshot.source.retrievedAt });
    assert.ok(validateMarketData(md).ok, `${key}: ${validateMarketData(md).errors.join()}`);
    for (const k of valued(md)) assert.ok(md[k].provenance, `${key}.${k}`);
    if (md.budget?.basis === 'numbeo' && valued(md).includes('budget')) assert.equal(md.budget.provenance.id, 'numbeo-user-snapshot');
  }
});

test('staleness: monthly > 45 days after retrieval, annual > 18 months after the reference period → status "stale" + stale_data warning', () => {
  assert.equal(STALENESS_RULES.monthly.maxAgeDays, 45);
  assert.equal(STALENESS_RULES.annual.maxMonthsAfterReferencePeriod, 18);
  assert.equal(isStale({ id: 'numbeo-apify', retrievedAt: '2026-10-31', referencePeriod: null }, day('2026-12-14')).stale, false);
  assert.equal(isStale({ id: 'numbeo-apify', retrievedAt: '2026-10-31', referencePeriod: null }, day('2026-12-16')).stale, true);
  assert.equal(isStale({ id: 'eurostat-x', retrievedAt: '2026-12-02', referencePeriod: '2024', frequency: 'annual' }, day('2026-06-29')).stale, false);
  assert.equal(isStale({ id: 'eurostat-x', retrievedAt: '2026-12-02', referencePeriod: '2024', frequency: 'annual' }, day('2026-07-01')).stale, true);
  assert.equal(new Date(referencePeriodEnd('2026-S1')).toISOString().slice(0, 10), '2026-06-30');
  const fresh = marketDataFromSnapshot(userSnapshot, 'AT-VIENNA', 'EUR', { apifySnapshot, now: day('2026-11-20') });
  assert.ok(!fresh.warnings.some((w) => w.code === 'stale_data'));
  const later = marketDataFromSnapshot(userSnapshot, 'AT-VIENNA', 'EUR', { apifySnapshot, now: day('2026-12-17') });
  assert.ok(validateMarketData(later).ok, validateMarketData(later).errors.join());
  assert.equal(later.budget.status, 'stale', 'user snapshot 31.10 + 45 days');
  assert.notEqual(later.rent.status, 'stale', 'Apify snapshot (newer) is not yet stale');
  assert.notEqual(later.status, 'cached', 'never presented as current');
  assert.match(later.warnings.find((w) => w.code === 'stale_data').message_ka, /თვიური ხარჯი — 31\.10\.2026/);
  const old = marketDataFromSnapshot(userSnapshot, 'AT-VIENNA', 'EUR', { apifySnapshot, now: day('2027-06-01') });
  assert.equal(old.status, 'stale');
  assert.ok(marketNotes(old).some((n) => n.testid === 'market-stale'));
  assert.ok(MARKET_WARNING_LABELS_KA.stale_data && MARKET_WARNING_LABELS_KA.low_confidence);
  assert.equal(applyStaleness(fresh, undefined), fresh, 'no clock → unchanged');
});

test('capital fallback is explicit: top-level fallback { kind, fromLocationId, fromCity, blocks }, never the city\'s own price', () => {
  const vat = marketDataFromSnapshot(userSnapshot, 'VA-VATICAN-CITY', 'EUR', { apifySnapshot });
  assert.ok(validateMarketData(vat).ok, validateMarketData(vat).errors.join());
  assert.equal(vat.fallback.kind, 'capital');
  assert.equal(vat.fallback.fromLocationId, 'IT-ROME');
  assert.equal(vat.fallback.fromCity, 'რომი');
  assert.deepEqual(vat.fallback.blocks.slice().sort(), valued(vat).sort(), 'whole record');
  for (const k of valued(vat)) assert.equal(vat[k].fallback, true, k);
  assert.ok(vat.warnings.some((w) => w.code === 'capital_fallback'), 'warning code kept');
  const line = marketNotes(vat).find((n) => n.testid === 'market-capital-fallback');
  assert.equal(line.text, `${CAPITAL_SCENARIO_LABEL_KA} (რომი): ქირა`, '2026-12-07: the UI shows market data for rent only');
  // partial: Ganja keeps own rent; only the filled blocks are listed
  const ganja = marketDataFromSnapshot(userSnapshot, 'AZ-GANJA', 'USD', { apifySnapshot });
  assert.ok(validateMarketData(ganja).ok);
  assert.ok(!ganja.fallback.blocks.includes('rent'));
  assert.deepEqual(ganja.fallback.blocks, valued(ganja).filter((k) => ganja[k].fallback === true));
  assert.deepEqual(capitalFallbackOf(ganja), ganja.fallback);
  // own city → no fallback
  assert.equal(marketDataFromSnapshot(userSnapshot, 'AT-VIENNA', 'EUR', { apifySnapshot }).fallback, undefined);
});

test('ranking flags: capital data in rent/living cost or stale/low-confidence data → visible warning; exact fresh city → none', () => {
  const vat = marketDataFromSnapshot(userSnapshot, 'VA-VATICAN-CITY', 'EUR', { apifySnapshot });
  const f = rankingFlags(vat, 1, livingDeduction(vat, 0).kind);
  assert.equal(f.capital, 'რომი');
  assert.match(f.text, /დედაქალაქის მონაცემი — საორიენტაციო სცენარი/);
  const vie = marketDataFromSnapshot(userSnapshot, 'AT-VIENNA', 'EUR', { apifySnapshot, now: day('2026-11-20') });
  assert.equal(rankingFlags(vie, 1, 'budget').text, null);
  const stale = marketDataFromSnapshot(userSnapshot, 'AT-VIENNA', 'EUR', { apifySnapshot, now: day('2026-12-17') });
  assert.equal(rankingFlags(stale, 1, 'budget').low, true, 'stale budget used for the deduction');
  assert.equal(rankingFlags(stale, 1, 'utilities').low, false, 'stale budget not used');
  const low = { ...vie, metricDetails: { rent_centre_1br: { confidence: 'low' } } };
  assert.equal(rankingFlags(low, 1, 'budget').low, true);
});

test('missing values are null, never 0 — snapshot, adapter, budget estimate, summary, living deduction', () => {
  const snap = structuredClone(userSnapshot);
  snap.cities['AT-VIENNA'].rent.centre_1br = { average: 0, low: 0, high: 0 };
  snap.cities['AT-VIENNA'].utilities.internet = { average: '0.00', low: null, high: null };
  snap.cities['AT-VIENNA'].budget = { single: { average: '' }, family4: null };
  const md = snapshotEntryToMarketData(snap, 'AT-VIENNA', 'USD');
  assert.equal(md.rent.items.centre_1br, null);
  assert.equal(md.utilities.internet, null);
  assert.equal(md.budget.single, null);
  assert.ok(!JSON.stringify(md).match(/"(?:average|low|high|basketItemsSum|costOfLiving)":"0(?:\.0+)?"/), 'no "0" value anywhere');
  assert.equal(estimateBudget(userSnapshot, '0', 'USD'), null);
  assert.equal(estimateBudget(userSnapshot, '', 'USD'), null);
  const row = buildSummaryRow({ locationId: 'AT-VIENNA', city_ka: 'ვენა', country_ka: null, currency: 'USD' }, () => [{ src: 'user-snapshot', md, date: '2026-10-31' }]);
  assert.equal(row.rentCentre1br, null);
  // living deduction: internet missing → only utilities deducted, labelled; never "+ 0"
  const d = livingDeduction({ ...md, budget: undefined, status: 'cached' }, 0);
  assert.equal(d.kind, 'utilities');
  assert.equal(d.incomplete, true);
  assert.match(d.label, /ინტერნეტის მონაცემი არ არის/);
  const r = livingRemainder('1000.00', { ...md, budget: undefined, status: 'cached' }, 0);
  assert.equal(r.deduction, md.utilities.basic85m2.average.includes('.') ? Number(md.utilities.basic85m2.average).toFixed(2) : `${md.utilities.basic85m2.average}.00`);
  const none = livingDeduction({ status: 'cached', utilities: { basic85m2: null, internet: null } }, 0);
  assert.equal(none.deduction, null);
});

test('no double counting: budget (already includes utilities) is never combined with utilities; rent and education subtracted once', () => {
  const vie = marketDataFromSnapshot(userSnapshot, 'AT-VIENNA', 'EUR', { apifySnapshot });
  const d = livingDeduction(vie, 0);
  assert.equal(d.kind, 'budget');
  const r = livingRemainder('3000.00', vie, 0);
  assert.equal(r.deduction, vie.budget.single.average.replace(/^(\d+)$/, '$1.00'));
  assert.equal(Number(r.value), Number((3000 - Number(vie.budget.single.average)).toFixed(2)), 'only the budget is deducted (no utilities on top)');
  // chain (2026-12-07, owner decision: only the rent is deducted from market data): S − G − edu + reimbursement = remainder, nothing else
  const exact = (v) => ({ value: v, exact: v });
  const res = { monthly: { S: exact('5000'), G: exact('1200'), T: exact('900'), F: exact('1000') }, education: { expense: exact('800'), total: exact('600') }, remainder: { value: exact('3600') } };
  const c = computeChain(res, { hasEdu: true });
  assert.equal(c.matches, true, 'S − G − edu + reimbursement equals the core remainder');
  assert.equal(c.living, undefined, 'no living-cost deduction in the chain');
  assert.deepEqual(chainRows(c).map((x) => x.sign), ['', '−', '−', '+', '='], 'chain ends with the remainder after rent (and education)');
  // utilities-only fallback only when there is no budget at all
  const noBudget = structuredClone(vie); delete noBudget.budget;
  assert.equal(livingDeduction(noBudget, 0).kind, 'utilities');
});

test('composeMarketData keeps provenance through the source order and restores it for legacy KV entries', () => {
  const legacy = structuredClone(apifySnapshotEntryToMarketData(apifySnapshot, 'AT-VIENNA', 'EUR'));
  for (const k of BLOCKS) if (legacy[k]) delete legacy[k].provenance;
  legacy.cache = { state: 'hit', expiresAt: null };
  const md = applyEstimatedBudget(composeMarketData({ locationId: 'AT-VIENNA', primary: legacy, ownSnapshot: snapshotEntryToMarketData(userSnapshot, 'AT-VIENNA', 'EUR') }), userSnapshot);
  assert.ok(validateMarketData(md).ok, validateMarketData(md).errors.join());
  assert.equal(md.rent.provenance.id, 'numbeo-apify');
  assert.equal(md.budget.provenance.id, 'numbeo-user-snapshot');
});
