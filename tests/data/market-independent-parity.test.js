// Independent verifier: online/offline parity on REAL data for 10 cities.
// Online = Worker /api/market with its KV seeded from the frozen live-site Numbeo layer (market-live-snapshot.json →
// numbeoLayerOf, i.e. what the cron would hold), offline = createOfflineMarket as src/ui/main.js wires it.
// The recommended values, confidences and sources the user sees must be identical; only cache bookkeeping may differ.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWorker, cacheKey } from '../../worker/market-worker.js';
import { createOfflineMarket } from '../../src/providers/offline.js';
import { numbeoLayerOf } from '../../src/providers/market-db.js';
import { rentFor, livingDeduction } from '../../src/ui/market.js';
import { toFixed2 } from '../../src/core/rational.js';
import liveSnapshot from '../../src/data/market-live-snapshot.json' with { type: 'json' };
import userSnapshot from '../../src/data/market-snapshot.json' with { type: 'json' };
import apifySnapshot from '../../src/data/market-apify-snapshot.json' with { type: 'json' };
import runtime from '../../src/data/market/runtime.json' with { type: 'json' };

const NOW = Date.parse('2026-12-03T10:00:00Z');
const CITIES = [['AT-VIENNA', 'EUR'], ['BE-BRUSSELS', 'EUR'], ['PL-WARSAW', 'EUR'], ['TR-ANKARA', 'EUR'], ['US-WASHINGTON', 'USD'], ['JP-TOKYO', 'USD'],
  ['AZ-BAKU', 'USD'], ['AZ-GANJA', 'USD'], ['CU-HAVANA', 'USD'], ['KZ-ASTANA', 'USD']];

function seededWorker() {
  const m = new Map();
  const kv = { async get(k, t) { const e = m.get(k); if (!e) return null; return t === 'json' ? JSON.parse(e) : e; }, async put(k, v) { m.set(k, v); } };
  for (const [key, e] of Object.entries(liveSnapshot.entries)) {
    const [loc, cur] = key.split('|');
    const layer = numbeoLayerOf(e, { userSnapshotDate: userSnapshot?.source?.retrievedAt ?? null });
    if (layer) m.set(cacheKey(loc, cur), JSON.stringify({ storedAt: NOW - 86400000, expiresAt: NOW + 29 * 86400000, data: layer }));
  }
  const w = createWorker({ snapshot: userSnapshot, apifySnapshot, runtime, fetchImpl: async () => new Response('[]', { status: 201 }), now: () => NOW, log: () => {} });
  return async (loc, cur) => JSON.parse(await (await w.fetch(new Request(`https://x/api/market?location=${loc}&currency=${cur}`), { MARKET_CACHE: kv })).text());
}

const view = (md) => {
  const det = md?.metricDetails ?? {};
  const liv = (a, c) => { const l = livingDeduction(md, { adults: a, children: c }); return l && l.deduction ? toFixed2(l.deduction) : null; };
  return {
    status: md?.status, rent1: rentFor(md, 1), rent2: rentFor(md, 2), rent3: rentFor(md, 3), living1: liv(1, 0), living4: liv(2, 2),
    details: Object.fromEntries(Object.entries(det).map(([k, d]) => [k, { v: d.recommendedValue, c: d.confidence, fb: !!d.fallback, est: !!d.estimated, src: (d.sourceValues || []).map((s) => `${s.sourceId}:${s.value}`) }])),
  };
};

test('independent parity: Worker (KV from live layer) and offline HTML show identical values/confidences for 10 real cities', async () => {
  const online = seededWorker();
  const offline = createOfflineMarket({ liveSnapshot, userSnapshot, apifySnapshot, runtime, now: () => NOW });
  for (const [loc, cur] of CITIES) {
    const on = await online(loc, cur); const off = offline(loc, cur);
    assert.ok(off, `${loc}: offline result`);
    assert.deepEqual(view(on), view(JSON.parse(JSON.stringify(off))), `${loc}|${cur}`);
  }
});

test('independent parity: full objects equal except cache bookkeeping', async () => {
  const online = seededWorker();
  const offline = createOfflineMarket({ liveSnapshot, userSnapshot, apifySnapshot, runtime, now: () => NOW });
  const strip = (md) => { const x = JSON.parse(JSON.stringify(md)); delete x.cache; return x; };
  const diffs = [];
  for (const [loc, cur] of CITIES) {
    const a = strip(await online(loc, cur)); const b = strip(offline(loc, cur));
    try { assert.deepEqual(a, b); } catch { diffs.push(loc); }
  }
  assert.deepEqual(diffs, [], `objects differ beyond cache state: ${diffs.join(', ')}`);
});
