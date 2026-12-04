// Consolidated database (contract §2–§5, methodology.json): schema + traceability, licence boundary, rent indexing,
// HBS × CC living cost, ECB conversion, refusal to overwrite on bad runs, determinism. Real repo sources + SYNTHETIC edge cases.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { validateLatest, validateSchema, validateObservationFile } from '../../scripts/market/validate.mjs';
import { consolidate, writeResult, loadObservationFiles, missionLocations, EURO_OR_PEGGED } from '../../scripts/market/consolidate.mjs';
import { runtimeView, latestToMarketData } from '../../src/providers/latest.js';
import { validateMarketData } from '../../src/providers/market-contract.js';
import schema from '../../src/data/market/schema.json' with { type: 'json' };
import methodology from '../../src/data/market/methodology.json' with { type: 'json' };
import sources from '../../src/data/market/sources.json' with { type: 'json' };
import normative from '../../src/data/normative-data.json' with { type: 'json' };
import committedLatest from '../../src/data/market/latest.json' with { type: 'json' };
import committedRuntime from '../../src/data/market/runtime.json' with { type: 'json' };

const ROOT = path.resolve(import.meta.dirname, '../..');
const DATE = committedLatest._meta.date;
const files = loadObservationFiles(path.join(ROOT, 'src/data/market/sources'));
const locations = missionLocations(normative);
const run = (over = {}) => consolidate({ files, methodology, sources, locations, date: DATE, ...over });
const real = run();
const M = (loc, metric) => real.latest[loc]?.metrics?.[metric];

test('committed latest.json / runtime.json are exactly what consolidate produces for their --date (deterministic, commit-ready)', () => {
  assert.equal(real.ok, true, real.reasons.join());
  assert.deepEqual(JSON.parse(JSON.stringify(real.latest)), committedLatest);
  assert.deepEqual(JSON.parse(JSON.stringify(runtimeView(real.latest))), committedRuntime);
  assert.deepEqual(JSON.parse(JSON.stringify(run().latest)), committedLatest, 'same input → same output');
  assert.equal(committedLatest._meta.generatedAt, `${DATE}T00:00:00Z`);
});

test('schema + traceability: every recommendedValue has ≥ 1 sourceValue with sourceId + url; no zeros; confidence enum', () => {
  for (const l of [committedLatest, committedRuntime]) {
    const v = validateLatest(l);
    assert.equal(v.ok, true, v.errors.slice(0, 5).join('\n'));
    assert.ok(v.stats.withValue > 300);
  }
  const bad = structuredClone(committedLatest);
  const loc = Object.keys(bad).find((k) => k !== '_meta');
  const m = Object.values(bad[loc].metrics)[0];
  m.sourceValues = [];
  assert.match(validateLatest(bad).errors.join(), /without a traceable sourceValue/);
  m.recommendedValue = '0';
  assert.ok(validateSchema(schema, bad).some((e) => e.includes('recommendedValue')));
});

test('licence boundary: only redistributionAllowed=true sources in latest.json (no Numbeo, no ICSC, no OECD); quality report has % only', () => {
  const allowed = new Set(Object.entries(sources.sources).filter(([, s]) => s.redistributionAllowed === true).map(([k]) => k));
  for (const id of committedLatest._meta.sources) assert.ok(allowed.has(id), id);
  const text = JSON.stringify(committedLatest);
  assert.doesNotMatch(text, /"sourceId":"numbeo/);
  assert.ok(real.changes.skippedSources.some((s) => s.sourceId === 'numbeo-audit'), 'numbeo-derived audit file not consolidated');
  const q = JSON.parse(readFileSync(path.join(ROOT, 'src/data/market/quality-report.json'), 'utf8'));
  assert.ok(q.vsNumbeo.rent_1br_vs_centre_1br.n >= 25);
  for (const row of Object.values(q.vsNumbeo.perCity)) for (const v of Object.values(row)) assert.equal(typeof v, 'number', 'percentages only');
});

test('rent: Eurostat survey (exact, ≤ 2 y) × HICP actual rentals June → latest month; raw survey + index factor kept; non-euro not indexed', () => {
  const b = M('BE-BRUSSELS', 'rent_1br');
  const raw = b.sourceValues.find((s) => s.role === 'primary'); const i0 = b.sourceValues.find((s) => s.role === 'index-base'); const i1 = b.sourceValues.find((s) => s.role === 'index-latest');
  assert.deepEqual([raw.sourceId, raw.referencePeriod, i0.referencePeriod, i0.sourceId], ['eurostat-prc_colc_rents', '2025', '2025-06', 'eurostat-hicp']);
  assert.equal(b.recommendedValue, (Math.round(Number(raw.value) * Number(i1.value) / Number(i0.value) * 100) / 100).toFixed(2));
  assert.equal(b.confidence, 'medium', 'official-only → medium');
  assert.equal(b.referencePeriod, i1.referencePeriod);
  const lon = M('GB-LONDON', 'rent_1br');
  assert.ok(!EURO_OR_PEGGED.includes('GB'));
  assert.ok(lon.warnings.some((w) => w.startsWith('not_indexed')));
  assert.equal(lon.recommendedValue, `${lon.sourceValues[0].value}.00`);
  // year-over-year jump warning (methodology: The Hague +29% 2024→2025)
  assert.ok(M('NL-THE-HAGUE', 'rent_1br').warnings.some((w) => w.startsWith('year_over_year_jump')));
});

test('living cost: Belgium HBS 2020 × PPP × HICP × CC_ex_rent / 100, aged to the latest HICP month (D9) × household scale (v2); Brussels 1763.48 at the CC month', () => {
  const b = M('BE-BRUSSELS', 'budget_ex_rent_1a');
  const a0 = b.sourceValues.find((s) => s.role === 'age-base'); const a1 = b.sourceValues.find((s) => s.role === 'age-latest');
  assert.deepEqual([a0.referencePeriod, a0.sourceId], ['2026-07', 'eurostat-hicp']);
  // lead hand check at the CC reference month (2026-07): 1763.48 EUR; aged with Belgian HICP total to the latest month
  assert.ok(Math.abs(Number(b.recommendedValue) - 1763.4838 * Number(a1.value) / Number(a0.value)) < 0.011, b.recommendedValue);
  assert.match(b.method, /354‰/);
  for (const [hh, f] of Object.entries(methodology.householdScale.compositions)) {
    const x = M('BE-BRUSSELS', `budget_ex_rent_${hh}`);
    if (!x) continue;
    assert.ok(Math.abs(Number(x.recommendedValue) - Number(b.recommendedValue) * Number(f)) < 0.02, hh);
  }
  // non-euro EU city: aged in the national currency (ECB monthly rates), same pattern as rents
  const w = M('PL-WARSAW', 'budget_ex_rent_1a');
  assert.deepEqual(['age-base', 'age-latest', 'fx-age-base', 'fx-age-latest'].map((r) => !!w.sourceValues.find((s) => s.role === r)), [true, true, true, true]);
  // outside the EU the coefficient is a cross-check only (D4): low + warning
  assert.equal(M('US-WASHINGTON', 'budget_ex_rent_1a').confidence, 'low');
  assert.ok(M('US-WASHINGTON', 'budget_ex_rent_1a').warnings.includes('expat basket at official exchange rate; cross-check only outside the EU'));
  // capital-copy coefficients (Geneva = Bern, San Francisco = Washington) are not used for budgets
  assert.equal(M('CH-GENEVA', 'budget_ex_rent_1a'), undefined);
  assert.equal(M('US-SAN-FRANCISCO', 'budget_ex_rent_1a'), undefined);
  assert.equal(M('CH-GENEVA', 'cc_ex_rent').fallback, true);
  // outside-EU series excludes housing → flagged; London uses the 2026 ext coefficient (tot is 2019)
  assert.ok(M('GB-LONDON', 'budget_ex_rent_1a').warnings.includes('cc_outside_eu_excludes_housing'));
});

test('ECB conversion: USD cities use the monthly average of the CC reference month; result is EUR value × rate', () => {
  const w = M('US-WASHINGTON', 'budget_ex_rent_1a');
  assert.equal(w.currency, 'USD');
  const fx = w.sourceValues.find((s) => s.role === 'fx');
  assert.deepEqual([fx.sourceId, fx.referencePeriod], ['ecb-exr', '2026-07']);
  const cc = Number(w.sourceValues.find((s) => s.role === 'primary').value);
  const be = 1763.4838; // Brussels at the CC reference month (outside-EU values are not aged — D9 applies to EU cities)
  assert.ok(Math.abs(Number(w.recommendedValue) - be * cc / 100 * Number(fx.value)) < 0.05);
  // pass-through in a foreign currency converted with the daily reference rate
  const t = M('GB-LONDON', 'transport_single');
  assert.equal(t.currency, 'EUR');
  assert.ok(t.sourceValues.some((s) => s.role === 'fx' && s.sourceId === 'ecb-exr'));
  // no ECB rate → kept in the original currency, flagged (Astana BNS rent per m² in KZT, information only)
  const a = M('KZ-ASTANA', 'rent_per_m2');
  assert.deepEqual([a.currency, a.confidence], ['KZT', 'low']);
});

test('identification: city-mapping.json lists sourceGeo + geoMatch per source; country/region data never marked exact', () => {
  const cm = real.cityMapping;
  assert.ok(cm['BE-BRUSSELS']['eurostat-prc_colc_rents'].some((x) => x.geoMatch === 'exact'));
  assert.ok(cm['AT-VIENNA']['eurostat-hicp'].every((x) => x.geoMatch === 'country'));
  assert.equal(M('US-NEW-YORK', 'electricity_kwh')?.confidence ?? 'low', 'low', 'region-level → low');
  assert.equal(M('AT-VIENNA', 'electricity_kwh').confidence, 'low', 'country-level → low');
});

/* ------------------------------------------------------------ synthetic: anomaly detection, incomplete data, refusal */
const obs = (o) => ({ sourceGeo: 'x', geoMatch: 'exact', unit: 'month', stat: 'average', n: null, range: { low: null, high: null, type: null }, url: 'https://example.org/synthetic', currency: 'EUR', ...o });
const rentFile = (vals, extra = []) => ({ file: 'synthetic/rents.json', data: { sourceId: 'eurostat-prc_colc_rents', retrievedAt: '2026-12-02', observations: [...Object.entries(vals).map(([loc, v]) => obs({ locationId: loc, metric: 'rent_1br', value: v, referencePeriod: '2025' })), ...extra] } });
const LOC2 = new Map([['AT-VIENNA', { currency: 'EUR', city: 'Vienna', country: 'AT' }], ['DE-BERLIN', { currency: 'EUR', city: 'Berlin', country: 'DE' }], ['FR-PARIS', { currency: 'EUR', city: 'Paris', country: 'FR' }]]);
const synth = (f, over = {}) => consolidate({ files: f, methodology, sources, locations: LOC2, date: '2026-12-03', ...over });

test('anomaly detection: implausible values (absolute bounds) are excluded; too many → refused', () => {
  const r = synth([rentFile({ 'AT-VIENNA': '1200', 'DE-BERLIN': '1300', 'FR-PARIS': '95000' })]);
  assert.equal(r.latest['FR-PARIS'], undefined);
  assert.ok(r.changes.implausible.includes('FR-PARIS.rent_1br:bounds'));
  assert.equal(r.ok, false);
  assert.match(r.reasons.join(), /implausible share/);
});

test('incomplete data: missing (null) observations never become values; unknown / non-redistributable sources are skipped', () => {
  const r = synth([
    rentFile({ 'AT-VIENNA': '1200' }, [obs({ locationId: 'DE-BERLIN', metric: 'rent_1br', value: null, referencePeriod: '2025' })]),
    { file: 'synthetic/numbeo.json', data: { sourceId: 'numbeo', retrievedAt: '2026-12-02', observations: [obs({ locationId: 'DE-BERLIN', metric: 'rent_1br', value: '999', referencePeriod: '2026' })] } },
    { file: 'synthetic/x.json', data: { sourceId: 'unknown-src', retrievedAt: '2026-12-02', observations: [] } },
    { file: 'synthetic/bad.json', error: 'invalid JSON: Unexpected token' },
  ]);
  assert.equal(r.latest['DE-BERLIN'], undefined);
  assert.deepEqual(r.changes.skippedSources.map((s) => s.sourceId).sort(), ['numbeo', 'unknown-src']);
  assert.equal(r.changes.failedSources.length, 1);
  assert.equal(r.latest['AT-VIENNA'].metrics.rent_1br.recommendedValue, '1200.00');
  assert.ok(r.latest['AT-VIENNA'].metrics.rent_1br.warnings.some((w) => w.startsWith('not_indexed')), 'no HICP in this synthetic run');
  // survey older than eurostatRentMaxAgeYears → not used
  const old = synth([{ file: 's', data: { sourceId: 'eurostat-prc_colc_rents', retrievedAt: '2026-12-02', observations: [obs({ locationId: 'AT-VIENNA', metric: 'rent_1br', value: '900', referencePeriod: '2022' })] } }]);
  assert.equal(old.latest['AT-VIENNA'], undefined);
});

test('refusal: coverage drop vs the previous latest.json → only changes/<date>.json is written; history check flags big jumps', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'mkt-'));
  const first = synth([rentFile({ 'AT-VIENNA': '1200', 'DE-BERLIN': '1300', 'FR-PARIS': '1500' })]);
  assert.equal(first.ok, true, first.reasons.join());
  assert.deepEqual(writeResult(first, dir, '2026-12-03').written.slice(0, 4), ['latest', 'runtime', 'history', 'changes']);
  const good = readFileSync(path.join(dir, 'latest.json'), 'utf8');
  const second = synth([rentFile({ 'AT-VIENNA': '1200' })], { previous: JSON.parse(good), date: '2026-12-04' });
  assert.equal(second.ok, false);
  assert.match(second.reasons.join(), /coverage drop/);
  assert.deepEqual(writeResult(second, dir, '2026-12-04').written, ['changes']);
  assert.equal(readFileSync(path.join(dir, 'latest.json'), 'utf8'), good, 'last valid latest.json untouched');
  assert.ok(!existsSync(path.join(dir, 'history', '2026-12-04.json')));
  const ch = JSON.parse(readFileSync(path.join(dir, 'changes', '2026-12-04.json'), 'utf8'));
  assert.equal(ch.refused, true);
  assert.deepEqual(ch.removedMetrics.sort(), ['DE-BERLIN.rent_1br', 'FR-PARIS.rent_1br']);
  const jump = synth([rentFile({ 'AT-VIENNA': '3000', 'DE-BERLIN': '1300', 'FR-PARIS': '1500' })], { previous: JSON.parse(good), date: '2026-12-04' });
  assert.ok(jump.changes.implausible.some((x) => x.startsWith('AT-VIENNA.rent_1br:history')));
  assert.equal(jump.latest['AT-VIENNA'].metrics.rent_1br.confidence, 'low');
  assert.deepEqual(jump.changes.significantChanges.map((x) => x.locationId), ['AT-VIENNA']);
});

test('observation files (§2): decimal strings, null for missing (never "0"), url + referencePeriod required; geoMatch "region" allowed', () => {
  assert.equal(validateObservationFile({ sourceId: 'x', retrievedAt: '2026-12-02', observations: [obs({ locationId: 'US-NEW-YORK', metric: 'electricity_kwh', value: '0.28', geoMatch: 'region', referencePeriod: '2026-09' })] }).ok, true);
  const bad = validateObservationFile({ sourceId: 'x', retrievedAt: '2026-12-02', observations: [obs({ locationId: 'AT-VIENNA', metric: 'rent_1br', value: '0', referencePeriod: '2024' }), obs({ locationId: 'AT-VIENNA', metric: 'rent_1br', value: 1000, referencePeriod: '2024', url: '' })] });
  assert.match(bad.errors.join(), /value: zero/);
  assert.match(bad.errors.join(), /not a decimal string/);
  assert.match(bad.errors.join(), /url: missing/);
  for (const f of files) if (f.data) assert.equal(validateObservationFile(f.data).ok, true, `${f.file}: ${validateObservationFile(f.data).errors.slice(0, 3).join('; ')}`);
});

test('latestToMarketData: official-only MarketData v2 + metricDetails (Brussels, no Numbeo)', () => {
  const md = latestToMarketData(committedRuntime, 'BE-BRUSSELS', 'EUR', { now: Date.parse(`${DATE}T00:00:00Z`) });
  assert.ok(validateMarketData(md).ok, validateMarketData(md)?.errors?.join());
  assert.equal(md.rent.recommended.rent_1br.average, M('BE-BRUSSELS', 'rent_1br').recommendedValue);
  assert.equal(md.budget.single.average, M('BE-BRUSSELS', 'budget_ex_rent_1a').recommendedValue);
  assert.equal(md.budget.family4.average, M('BE-BRUSSELS', 'budget_ex_rent_2a2c').recommendedValue, 'composition to the cent (D6)');
  assert.equal(md.metricDetails.budget_ex_rent_1a.confidence, 'medium');
  assert.equal(latestToMarketData(committedRuntime, 'BE-BRUSSELS', 'USD'), null, 'no currency conversion in the adapter');
});
