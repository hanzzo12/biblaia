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

test('household scale: f(a, c) = 1 + 0.67 (a − 1) + 0.41 c reproduces methodology compositions; children are < 18', () => {
  const C = METHODOLOGY.householdScale.compositions;
  assert.deepEqual([householdFactor(1, 0), householdFactor(2, 0), householdFactor(1, 1), householdFactor(2, 1), householdFactor(2, 2), householdFactor(2, 3)], [C['1a'], C['2a'], C['1a1c'], C['2a1c'], C['2a2c'], C['2a3c']]);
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

test('living cost: official ↔ Numbeo single × 1.71 — agree → high (EU CC) / medium (outside-EU CC); > 100% apart → null + insufficient, both shown', () => {
  const agree = merge(official({ budget_ex_rent_1a: metric('1800.00') }), numbeo({ single: '1000.00' })); // 1000 × 1.71 = 1710 → 5.3%
  const d = agree.metricDetails.budget_ex_rent_1a;
  assert.deepEqual([d.confidence, d.recommendedValue, d.sourceDisagreementPercent], ['high', '1800.00', '5.3']);
  assert.deepEqual([agree.budget.single.average, agree.budget.basis, agree.budget.family4.average], ['1800.00', 'official', (1800 * 2.49).toFixed(2)]);
  const ext = merge(official({ budget_ex_rent_1a: metric('1800.00', { sourceId: 'eurostat-prc_colc_ext', warnings: ['cc_outside_eu_excludes_housing'] }) }), numbeo({ single: '1000.00' }));
  assert.equal(ext.metricDetails.budget_ex_rent_1a.confidence, 'medium');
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
  assert.equal(householdBudget(md, { adults: 2, children: 1 }).value, (1800 * 2.08).toFixed(2));
  const liv = livingDeduction(md, { adults: 2, children: 2 });
  assert.equal(liv.kind, 'budget');
  assert.match(liv.label, /2 ზრდასრული \+ 2 ბავშვი/);
  assert.equal(toFixed2(liv.deduction), (1800 * 2.49).toFixed(2));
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
