// Independent verifier: runtime (buildMarketData, as the app runs it offline) against the written methodology
// (docs/market-data/methodology.md §3, §6). Uses the live-site Numbeo layer at runtime only; no values are written.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createOfflineMarket } from '../../src/providers/offline.js';
import { NUMBEO_LIVING_CALIBRATION } from '../../src/providers/market-db.js';
import liveSnapshot from '../../src/data/market-live-snapshot.json' with { type: 'json' };
import userSnapshot from '../../src/data/market-snapshot.json' with { type: 'json' };
import apifySnapshot from '../../src/data/market-apify-snapshot.json' with { type: 'json' };
import runtime from '../../src/data/market/runtime.json' with { type: 'json' };

const NOW = Date.parse('2026-12-03T10:00:00Z');
const off = createOfflineMarket({ liveSnapshot, userSnapshot, apifySnapshot, runtime, now: () => NOW });
const ALL = Object.keys(liveSnapshot.entries).map((k) => k.split('|'));

test('Numbeo-only living cost is estimated and never above "low"; capital data never above "insufficient"', () => {
  for (const [loc, cur] of ALL) {
    const d = off(loc, cur)?.metricDetails?.budget_ex_rent_1a;
    if (!d || d.sourceValues?.[0]?.sourceId !== 'numbeo') continue;
    // methodology 2026-12-03c livingExRent.nonEu: outside the EU calibrated Numbeo cross-checked by the official coefficient may be "medium"
    if (d.sourceValues.some((s) => s.role === 'cross-check' && s.sourceId === 'eurostat-prc_colc_ext')) { assert.ok(d.confidence !== 'high', loc); continue; }
    assert.equal(d.estimated, true, loc);
    assert.ok(['low', 'insufficient'].includes(d.confidence), `${loc}: ${d.confidence}`);
    if (d.fallback) assert.equal(d.confidence, 'insufficient', loc);
  }
});

test('rent: Eurostat value is always the recommended one where it exists; Numbeo shown only as cross-check', () => {
  for (const [loc, cur] of ALL) {
    const o = runtime[loc]?.metrics?.rent_1br; if (!o) continue;
    const d = off(loc, cur).metricDetails.rent_1br;
    assert.equal(d.recommendedValue, o.recommendedValue, loc);
    assert.equal(d.sourceValues[0].sourceId, 'eurostat-prc_colc_rents', loc);
  }
});

// methodology.md §3: "> 100% (twice) → not recommended (insufficient): sources incompatible — probably the exchange-rate
// regime or an expatriate basket (e.g. Baku 3.5×, Chisinau 2.95×, Tehran, Havana)". The runtime only applies this when the
// Numbeo budget is Numbeo's own; with an index-estimated or missing Numbeo budget the official value stays "medium".
test('methodology §3: an official living cost > 2× calibrated Numbeo (any Numbeo basis) is not shown at medium/high', () => {
  const bad = [];
  for (const [loc, cur] of ALL) {
    const md = off(loc, cur); const d = md?.metricDetails?.budget_ex_rent_1a; const o = runtime[loc]?.metrics?.budget_ex_rent_1a;
    const single = liveSnapshot.entries[`${loc}|${cur}`]?.budget?.single?.average;
    if (!o || !single || liveSnapshot.entries[`${loc}|${cur}`]?.resolvedLocation?.matchStatus !== 'exact') continue;
    const ratio = Number(o.recommendedValue) / (Number(single) * Number(NUMBEO_LIVING_CALIBRATION));
    if (ratio > 2 && ['medium', 'high'].includes(d.confidence)) bad.push(`${loc} ×${ratio.toFixed(2)} ${d.confidence}`);
  }
  assert.deepEqual(bad, []);
});

test('methodology §3: Tehran and Havana (named in the methodology as incompatible) are not recommended', () => {
  for (const loc of ['IR-TEHRAN', 'CU-HAVANA']) assert.equal(off(loc, 'USD').metricDetails.budget_ex_rent_1a.confidence, 'insufficient', loc);
});
