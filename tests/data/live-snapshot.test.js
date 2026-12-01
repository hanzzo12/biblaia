// src/data/market-live-snapshot.json — ცოცხალი საიტის გაყინული ასლი ოფლაინ ფაილისთვის (scripts/import-live-market.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateMarketData } from '../../src/providers/market-contract.js';

const ROOT = new URL('../../', import.meta.url).pathname;
const live = JSON.parse(readFileSync(`${ROOT}src/data/market-live-snapshot.json`, 'utf8'));
const data = JSON.parse(readFileSync(`${ROOT}src/data/normative-data.json`, 'utf8'));
const avg = (x) => (x?.average == null ? null : Number(x.average));

test('every mission city has an entry in its funding currency; all valid MarketData v2 with data', () => {
  assert.equal(live.kind, 'market-live-export');
  const pairs = new Map();
  for (const m of data.missions) if (m.locationId && !pairs.has(m.locationId)) pairs.set(m.locationId, m.fundingCurrency);
  for (const [loc, cur] of pairs) {
    const md = live.entries[`${loc}|${cur}`];
    assert.ok(md, `${loc}|${cur} missing`);
    assert.ok(validateMarketData(md).ok, `${loc} invalid`);
    assert.equal(md.requestedLocationId, loc);
    assert.equal(md.currency, cur);
    assert.ok(['fresh', 'cached', 'stale', 'partial'].includes(md.status), `${loc}: ${md.status}`);
    assert.deepEqual(md.cache, { state: 'snapshot', expiresAt: null });
    assert.ok(md.warnings.some((w) => w.code === 'snapshot_copy' && /^შენახული მონაცემი · \d{2}\.\d{2}\.\d{4}$/.test(w.message_ka)), `${loc}: date badge`);
  }
  assert.equal(Object.keys(live.entries).length, pairs.size);
});

test('values are plausible (same guard as the Worker refresh: rent ≤ 20000, meal ≤ 150)', () => {
  for (const [key, md] of Object.entries(live.entries)) {
    for (const [k, v] of Object.entries(md.rent?.items || {})) if (avg(v) != null) assert.ok(avg(v) > 0 && avg(v) <= 20000, `${key} ${k} ${avg(v)}`);
    const meal = avg(md.restaurants?.inexpensiveMeal);
    if (meal != null) assert.ok(meal > 0 && meal <= 150, `${key} meal ${meal}`);
  }
});

test('no secrets or personal data in the export', () => {
  const raw = readFileSync(`${ROOT}src/data/market-live-snapshot.json`, 'utf8');
  assert.doesNotMatch(raw, new RegExp(['apify', '_api_'].join('') + '[A-Za-z0-9]{10,}'));
  assert.doesNotMatch(raw, /token|password/i);
});
