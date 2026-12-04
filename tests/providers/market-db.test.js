// Runtime merge of the official database with Numbeo (methodology.json rules) and online/offline parity.
// Official values: SYNTHETIC records in the runtime.json shape; Numbeo: the repo snapshot copies (runtime only).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeWithNumbeo, buildMarketData, householdFactor, householdOf, householdBudget, numbeoLayerOf, METHODOLOGY } from '../../src/providers/market-db.js';
import { createOfflineMarket } from '../../src/providers/offline.js';
import { snapshotEntryToMarketData } from '../../src/providers/snapshot.js';
import { marketDataFromSnapshot } from '../../src/providers/resolve.js';
import { validateMarketData } from '../../src/providers/market-contract.js';
import { createWorker, cacheKey } from '../../worker/market-worker.js';
import { normalizeApify } from '../../src/providers/apify-numbeo-adapter.js';
import { livingDeduction, rentFor, rankingFlags } from '../../src/ui/market.js';
import { toFixed2 } from '../../src/core/rational.js';
import { SYNTHETIC_NAMES, flatPrices, rankingsRows } from './fixtures/apify-synthetic.js';
import userSnapshot from '../../src/data/market-snapshot.json' with { type: 'json' };
import apifySnapshot from '../../src/data/market-apify-snapshot.json' with { type: 'json' };
import runtime from '../../src/data/market/runtime.json' with { type: 'json' };

const NOW = Date.parse('2026-12-03T10:00:00Z');
const CTX = { locationId: 'AT-VIENNA', currency: 'EUR' };
const URL = 'https://example.org/synthetic';
const sv = (sourceId, value, role = 'primary') => ({ sourceId, value, currency: 'EUR', referencePeriod: '2026-S2', retrievedAt: '2026-12-02', url: URL, geoMatch: 'exact', stat: 'average', n: null, role });
const metric = (value, o = {}) => ({ recommendedValue: value, currency: 'EUR', unit: 'month', range: { low: null, high: null, type: null }, confidence: 'medium', confidenceReason: 'official', method: 'synthetic',
  referencePeriod: '2026-S2', retrievedAt: '2026-12-02', sourceValues: [sv(o.sourceId ?? 'eurostat-prc_colc_tot', value)], sourceDisagreementPercent: null, estimated: false, fallback: false, fallbackFrom: null, stale: false, warnings: o.warnings ?? [] });
const official = (metrics) => ({ currency: 'EUR', metrics });
/** Numbeo Vienna (user snapshot, EUR) with centre 1br average/low/high and single budget overridden */
function numbeo({ rent = '1000.00', low = '800.00', high = '1400.00', single = '1000.00', basis = 'numbeo' } = {}) {
  const md = snapshotEntryToMarketData(userSnapshot, 'AT-VIENNA', 'EUR');
  md.rent.items.centre_1br = { average: rent, low, high };
  md.budget = { ...md.budget, single: { average: single, low: null, high: null }, basis, estimated: basis !== 'numbeo' };
  return md;
}
const merge = (off, n) => mergeWithNumbeo(off, n, METHODOLOGY, NOW, CTX);

test('household scale (v2): factors come from methodology.json compositions and equal 1 + aw (a − 1) + cw c; children are < 18', () => {
  const C = METHODOLOGY.householdScale.compositions;
  assert.deepEqual([householdFactor(1, 0), householdFactor(2, 0), householdFactor(1, 1), householdFactor(2, 1), householdFactor(2, 2), householdFactor(2, 3)], [C['1a'], C['2a'], C['1a1c'], C['2a1c'], C['2a2c'], C['2a3c']]);
  const { adultWeight: aw, childWeight: cw } = METHODOLOGY.householdScale;
  for (const [k, v] of Object.entries(C)) { const [, a, c] = /^(\d)a(?:(\d)c)?$/.exec(k); assert.equal(Number(v).toFixed(2), (1 + Number(aw) * (a - 1) + Number(cw) * Number(c ?? 0)).toFixed(2), k); }
  assert.equal(householdFactor(3, 0), (1 + 2 * Number(aw)).toFixed(2), 'not a listed composition → formula');
  assert.deepEqual(householdOf([{ role: 'spouse', age: 40 }, { role: 'child', age: 17 }, { role: 'child', age: 19 }]), { adults: 3, children: 1 });
  assert.deepEqual(householdOf([{ role: 'spouse', age: null }, { role: 'child', age: null }]), { adults: 2, children: 1 });
});

test('rent agreement bands: ≤ 35% high, ≤ 75% medium, else low but Eurostat kept; Numbeo shown as cross-check', () => {
  for (const [nb, conf] of [['1100.00', 'high'], ['800.00', 'medium'], ['400.00', 'low']]) {
    const md = merge(official({ rent_1br: metric('1250.00', { sourceId: 'eurostat-prc_colc_rents' }) }), numbeo({ rent: nb, low: null, high: null }));
    assert.ok(validateMarketData(md).ok, validateMarketData(md)?.errors?.join());
    const d = md.metricDetails.rent_1br;
    assert.equal(d.confidence, conf, nb);
    assert.equal(d.recommendedValue, '1250.00');
    assert.deepEqual(d.sourceValues.map((s) => s.sourceId), ['eurostat-prc_colc_rents', 'numbeo']);
    assert.equal(md.rent.recommended.rent_1br.average, '1250.00');
    assert.equal(rentFor(md, 1), '1250.00', 'UI prefill uses the recommended rent');
  }
});

test('Numbeo-only rent: medium for own city with high/low ≤ 2.5, low otherwise; capital data → insufficient + fallback (scenario)', () => {
  assert.equal(merge(null, numbeo({ low: '800.00', high: '1400.00' })).metricDetails.rent_1br.confidence, 'medium');
  assert.equal(merge(null, numbeo({ low: '400.00', high: '1400.00' })).metricDetails.rent_1br.confidence, 'low');
  const vat = buildMarketData({ locationId: 'VA-VATICAN-CITY', currency: 'EUR', userSnapshot, apifySnapshot, runtime: null, now: NOW });
  const d = vat.metricDetails.rent_1br;
  assert.deepEqual([d.confidence, d.fallback, d.fallbackFrom], ['insufficient', true, 'IT-ROME']);
  assert.equal(vat.rent.recommended.rent_1br.average, d.recommendedValue, 'scenario value kept, flagged');
  assert.equal(rankingFlags(vat, 1, livingDeduction(vat, 0).kind).capital, 'რომი');
});

test('living cost (EU): official ↔ Numbeo single × 1.71 — agree → high; > 100% apart → null + insufficient, both shown', () => {
  const agree = merge(official({ budget_ex_rent_1a: metric('1800.00') }), numbeo({ single: '1000.00' })); // 1000 × 1.71 = 1710 → 5.3%
  const d = agree.metricDetails.budget_ex_rent_1a;
  assert.deepEqual([d.confidence, d.recommendedValue, d.sourceDisagreementPercent], ['high', '1800.00', '5.3']);
  const F4 = METHODOLOGY.householdScale.compositions['2a2c'];
  assert.deepEqual([agree.budget.single.average, agree.budget.basis, agree.budget.family4.average], ['1800.00', 'official', (Math.round(1800 * Number(F4) * 100) / 100).toFixed(2)]);
  const far = merge(official({ budget_ex_rent_1a: metric('4000.00') }), numbeo({ single: '1000.00' })); // 4000 / 1710 − 1 = 134%
  const f = far.metricDetails.budget_ex_rent_1a;
  assert.deepEqual([f.recommendedValue, f.confidence, f.incompatible], [null, 'insufficient', true]);
  assert.deepEqual(f.alternatives.map((a) => a.value), ['4000.00', '1710.00']);
  assert.equal(far.budget.single, null);
  // UI: insufficient → no subtraction at all (no utilities fallback), alternatives listed
  const liv = livingDeduction(far, 0);
  assert.deepEqual([liv.deduction, liv.insufficient], [null, true]);
  assert.match(liv.note, /4 000\.00|4000\.00/);
});

test('D1: > 100% apart → insufficient also when the Numbeo budget is index-estimated (EU and outside the EU)', () => {
  const eu = merge(official({ budget_ex_rent_1a: metric('4000.00') }), numbeo({ single: '1000.00', basis: 'estimated-from-index' })).metricDetails.budget_ex_rent_1a;
  assert.deepEqual([eu.recommendedValue, eu.confidence, eu.incompatible], [null, 'insufficient', true]);
  const ok = merge(official({ budget_ex_rent_1a: metric('1800.00') }), numbeo({ single: '1000.00', basis: 'estimated-from-index' })).metricDetails.budget_ex_rent_1a;
  assert.deepEqual([ok.recommendedValue, ok.confidence], ['1800.00', 'medium'], 'index-estimated Numbeo never confirms to high');
  const ext = (v, single, basis = 'numbeo') => merge(official({ budget_ex_rent_1a: metric(v, { sourceId: 'eurostat-prc_colc_ext', warnings: ['cc_outside_eu_excludes_housing', 'expat basket at official exchange rate; cross-check only outside the EU'] }) }), numbeo({ single, basis })).metricDetails.budget_ex_rent_1a;
  assert.deepEqual([ext('4000.00', '1000.00', 'estimated-from-index').confidence, ext('4000.00', '1000.00', 'estimated-from-index').recommendedValue], ['insufficient', null]);
});

test('nonEu (D4): outside the EU the recommendation is Numbeo single × 1.71; the official coefficient is a cross-check', () => {
  const W = ['cc_outside_eu_excludes_housing', 'expat basket at official exchange rate; cross-check only outside the EU'];
  const ext = (v, n, basis = 'numbeo') => merge(official({ budget_ex_rent_1a: metric(v, { sourceId: 'eurostat-prc_colc_ext', warnings: W }) }), n === null ? (() => { const x = numbeo(); delete x.budget; return x; })() : numbeo({ single: n, basis }));
  const close = ext('1800.00', '1000.00').metricDetails.budget_ex_rent_1a; // 1710 vs 1800: 5.3%
  assert.deepEqual([close.recommendedValue, close.confidence, close.estimated, close.sourceValues[0].sourceId, close.sourceValues[1].role], ['1710.00', 'medium', true, 'numbeo', 'cross-check']);
  assert.equal(ext('2600.00', '1000.00').metricDetails.budget_ex_rent_1a.confidence, 'low', '35–100% apart → low');
  assert.equal(ext('1800.00', '1000.00', 'estimated-from-index').metricDetails.budget_ex_rent_1a.confidence, 'low', 'index-estimated Numbeo → ≤ low');
  const far = ext('4000.00', '1000.00').metricDetails.budget_ex_rent_1a;
  assert.deepEqual([far.recommendedValue, far.confidence, far.alternatives.map((a) => a.value)], [null, 'insufficient', ['4000.00', '1710.00']]);
  const none = ext('1800.00', null);
  assert.deepEqual([none.metricDetails.budget_ex_rent_1a.recommendedValue, none.metricDetails.budget_ex_rent_1a.confidence], ['1800.00', 'low'], 'no Numbeo → coefficient, low');
});

test('living cost without an official coefficient: Numbeo × 1.71 estimated (≤ low); index-estimated → low; nothing → insufficient', () => {
  const own = merge(null, numbeo({ single: '1000.00' })).metricDetails.budget_ex_rent_1a;
  assert.deepEqual([own.recommendedValue, own.estimated, own.confidence], ['1710.00', true, 'low']);
  const idx = merge(null, numbeo({ single: '1000.00', basis: 'estimated-from-index' }));
  assert.deepEqual([idx.metricDetails.budget_ex_rent_1a.confidence, idx.budget.basis], ['low', 'estimated-from-index']);
  const n = numbeo(); delete n.budget;
  const none = merge(null, n).metricDetails.budget_ex_rent_1a;
  assert.deepEqual([none.recommendedValue, none.confidence], [null, 'insufficient']);
});

test('household budget = 1-adult value × scale; the chain deduction uses the actual composition', () => {
  const md = merge(official({ budget_ex_rent_1a: metric('1800.00') }), numbeo({ single: '1000.00' }));
  const C = METHODOLOGY.householdScale.compositions;
  assert.equal(householdBudget(md, { adults: 2, children: 1 }).value, (Math.round(1800 * Number(C['2a1c']) * 100) / 100).toFixed(2));
  const liv = livingDeduction(md, { adults: 2, children: 2 });
  assert.equal(liv.kind, 'budget');
  assert.match(liv.label, /2 ზრდასრული \+ 2 ბავშვი/);
  assert.equal(toFixed2(liv.deduction), (Math.round(1800 * Number(C['2a2c']) * 100) / 100).toFixed(2));
});

test('metricDetails: every recommended value is traceable (sourceId + url); Numbeo values only appear at runtime', () => {
  const md = buildMarketData({ ...CTX, userSnapshot, apifySnapshot, runtime, now: NOW });
  assert.ok(validateMarketData(md).ok, validateMarketData(md)?.errors?.join());
  for (const [k, d] of Object.entries(md.metricDetails)) if (d.recommendedValue != null) assert.ok(d.sourceValues.some((s) => s.sourceId && s.url), k);
  assert.ok(md.metricDetails.rent_1br.sourceValues.some((s) => s.sourceId === 'eurostat-prc_colc_rents'));
  assert.ok(md.metricDetails.rent_1br.sourceValues.some((s) => s.sourceId === 'numbeo' && s.role === 'cross-check'));
  assert.ok(['high', 'medium'].includes(md.metricDetails.budget_ex_rent_1a.confidence));
});

/* ------------------------------------------------------------ online / offline parity */
function worker(deps = {}) {
  const clock = { t: NOW }; const m = new Map();
  const kv = { async get(k, t) { const e = m.get(k); if (!e) return null; return t === 'json' ? JSON.parse(e) : e; }, async put(k, v) { m.set(k, v); } };
  const w = createWorker({ snapshot: userSnapshot, apifySnapshot, runtime, fetchImpl: async () => new Response('[]', { status: 201 }), now: () => clock.t, log: () => {}, ...deps });
  const get = async (loc, cur) => JSON.parse(await (await w.fetch(new Request(`https://x/api/market?location=${loc}&currency=${cur}`), { MARKET_CACHE: kv })).text());
  return { kv, get };
}

test('parity: Worker (/api/market) and offline HTML build identical MarketData from the same inputs (snapshots + runtime.json)', async () => {
  const w = worker();
  const off = createOfflineMarket({ userSnapshot, apifySnapshot, runtime, now: () => NOW });
  for (const [loc, cur] of [['AT-VIENNA', 'EUR'], ['US-WASHINGTON', 'USD'], ['AZ-GANJA', 'USD'], ['VA-VATICAN-CITY', 'EUR'], ['AZ-BAKU', 'USD'], ['FR-STRASBOURG', 'EUR']]) {
    assert.deepEqual(await w.get(loc, cur), JSON.parse(JSON.stringify(off(loc, cur))), `${loc}`);
  }
});

test('parity: a frozen Worker response (market-live-snapshot.json) rebuilds offline to the same result', async () => {
  const w = worker();
  const data = normalizeApify({ locationId: 'AT-VIENNA', currency: 'EUR', entry: SYNTHETIC_NAMES.locations['AT-VIENNA'], prices: { status: 'ok', items: flatPrices() }, rankings: { status: 'ok', items: rankingsRows() }, fetchedAt: '2026-12-01T00:00:00Z' });
  await w.kv.put(cacheKey('AT-VIENNA', 'EUR'), JSON.stringify({ storedAt: NOW - 86400000, expiresAt: NOW + 29 * 86400000, data }));
  const online = await w.get('AT-VIENNA', 'EUR');
  assert.equal(online.rent.items.centre_1br.average, '1234.56', 'KV layer used');
  const off = createOfflineMarket({ liveSnapshot: { entries: { 'AT-VIENNA|EUR': online } }, userSnapshot, apifySnapshot, runtime, now: () => NOW });
  assert.deepEqual(JSON.parse(JSON.stringify(off('AT-VIENNA', 'EUR'))), online);
  assert.equal(numbeoLayerOf(online).metricDetails, undefined, 'merge artefacts stripped before re-merging');
});

test('legacy path: without runtime.json the result is the Numbeo composition with calibrated living cost (still valid v2)', () => {
  const a = buildMarketData({ ...CTX, userSnapshot, apifySnapshot, runtime: null, now: NOW });
  const b = marketDataFromSnapshot(userSnapshot, 'AT-VIENNA', 'EUR', { apifySnapshot, now: NOW });
  assert.ok(validateMarketData(a).ok);
  assert.deepEqual(a.rent.items, b.rent.items);
  assert.equal(a.budget.single.average, (Math.round(Number(b.budget.single.average) * 171) / 100).toFixed(2));
});

test('D6: the app\'s household budgets equal latest.json compositions to the cent wherever the official value is recommended', async () => {
  const latest = (await import('../../src/data/market/latest.json', { with: { type: 'json' } })).default;
  const live = (await import('../../src/data/market-live-snapshot.json', { with: { type: 'json' } })).default;
  const off = createOfflineMarket({ liveSnapshot: live, userSnapshot, apifySnapshot, runtime, now: () => NOW });
  const HH = { '2a': [2, 0], '1a1c': [1, 1], '2a1c': [2, 1], '2a2c': [2, 2] };
  let n = 0;
  for (const key of Object.keys(live.entries)) {
    const [loc, cur] = key.split('|');
    const md = off(loc, cur); const d = md?.metricDetails?.budget_ex_rent_1a;
    if (!d || d.recommendedValue !== latest[loc]?.metrics?.budget_ex_rent_1a?.recommendedValue || d.sourceValues[0].sourceId === 'numbeo') continue;
    for (const [hh, [a, c]] of Object.entries(HH)) { assert.equal(householdBudget(md, { adults: a, children: c }).value, latest[loc].metrics[`budget_ex_rent_${hh}`].recommendedValue, `${loc} ${hh}`); n++; }
  }
  assert.ok(n >= 80, `compared ${n}`);
});
