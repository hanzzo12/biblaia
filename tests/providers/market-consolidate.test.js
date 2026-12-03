// Consolidated database plumbing (contract §4–§5): schema + traceability validator, consolidate.mjs (refuses to overwrite
// on incomplete/suspicious results), latestToMarketData (MarketData v2 + per-metric details). SYNTHETIC observations only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { validateLatest, validateSchema, validateObservationFile } from '../../scripts/market/validate.mjs';
import { consolidate, writeResult, DEFAULT_METHODOLOGY, missionLocations } from '../../scripts/market/consolidate.mjs';
import { latestToMarketData, LATEST_METRIC_MAP } from '../../src/providers/latest.js';
import { validateMarketData } from '../../src/providers/market-contract.js';
import schema from '../../src/data/market/schema.json' with { type: 'json' };

const URL1 = 'https://example.org/synthetic/a';
const obs = (o) => ({ sourceGeo: null, geoMatch: 'exact', unit: 'month', stat: 'average', n: null, range: { low: null, high: null, type: null }, url: URL1, ...o });
const file = (sourceId, retrievedAt, observations) => ({ file: `src/data/market/sources/${sourceId}/${retrievedAt}.json`, data: { sourceId, retrievedAt, script: 'synthetic', observations } });
const LOCS = new Map([['AT-VIENNA', { currency: 'EUR', city: 'Vienna' }], ['US-NEW-YORK', { currency: 'USD', city: 'New York' }], ['IT-ROME', { currency: 'EUR', city: 'Rome' }]]);
const FX = file('ecb-exr', '2026-12-02', [
  obs({ locationId: null, geoMatch: null, metric: 'fx_USD_per_EUR', value: '1.25', currency: 'USD', unit: 'rate', referencePeriod: '2026-11' }),
  obs({ locationId: null, geoMatch: null, metric: 'fx_USD_per_EUR', value: '1.10', currency: 'USD', unit: 'rate', referencePeriod: '2026-10' }),
]);
function baseFiles() {
  return [
    FX,
    file('src-a', '2026-12-01', [
      obs({ locationId: 'AT-VIENNA', metric: 'rent_centre_1br', value: '1000', currency: 'EUR', referencePeriod: '2026-11', range: { low: '800', high: '1300', type: 'published-min-max' } }),
      obs({ locationId: 'AT-VIENNA', metric: 'rent_centre_1br', value: '900', currency: 'EUR', referencePeriod: '2025-11' }),
      obs({ locationId: 'US-NEW-YORK', metric: 'rent_centre_1br', value: '3000', currency: 'EUR', referencePeriod: '2026-11' }),
      obs({ locationId: 'AT-VIENNA', metric: 'idx_col_ex_rent', value: '65.4', currency: null, unit: 'index', stat: 'index', base: 'New York=100', referencePeriod: '2026' }),
      obs({ locationId: 'IT-ROME', metric: 'internet', value: null, currency: 'EUR', referencePeriod: null }),
    ]),
    file('src-b', '2026-12-02', [
      obs({ locationId: 'AT-VIENNA', metric: 'rent_centre_1br', value: '1100', currency: 'EUR', referencePeriod: '2026-10' }),
      obs({ locationId: 'IT-ROME', metric: 'rent_centre_1br', value: '1200', currency: 'EUR', referencePeriod: '2024', geoMatch: 'country' }),
      obs({ locationId: 'XX-NOWHERE', metric: 'rent_centre_1br', value: '1', currency: 'EUR', referencePeriod: '2026' }),
    ]),
  ];
}

test('schema: valid record passes; 0 instead of null, missing fields and unknown fields fail', () => {
  const m = { recommendedValue: '1180.00', currency: 'EUR', unit: 'month', range: { low: null, high: null, type: null }, confidence: 'medium', confidenceReason: 'x', method: 'y',
    referencePeriod: '2026-11', retrievedAt: '2026-12-01', sourceValues: [{ sourceId: 's', value: '1180.00', currency: 'EUR', referencePeriod: '2026-11', retrievedAt: '2026-12-01', url: URL1, geoMatch: 'exact', stat: 'average', n: null }],
    sourceDisagreementPercent: null, estimated: false, fallback: false, fallbackFrom: null, warnings: [] };
  assert.deepEqual(validateSchema(schema, { 'AT-VIENNA': { currency: 'EUR', metrics: { rent_centre_1br: m } } }), []);
  assert.ok(validateSchema(schema, { 'AT-VIENNA': { currency: 'EUR', metrics: { rent_centre_1br: { ...m, recommendedValue: '0' } } } }).some((e) => e.includes('recommendedValue')));
  assert.ok(validateSchema(schema, { 'AT-VIENNA': { currency: 'EUR', metrics: { rent_centre_1br: { ...m, confidence: 'great' } } } }).length > 0);
  assert.ok(validateSchema(schema, { 'AT-VIENNA': { currency: 'EUR', metrics: { rent_centre_1br: { ...m, extra: 1 } } } }).some((e) => e.includes('unknown_field')));
  const { confidence, ...noConf } = m; void confidence;
  assert.ok(validateSchema(schema, { 'AT-VIENNA': { currency: 'EUR', metrics: { x: noConf } } }).some((e) => e.endsWith('confidence: missing')));
  assert.ok(validateSchema(schema, { 'at-vienna': { currency: 'EUR', metrics: {} } }).length > 0, 'locationId pattern');
});

test('traceability: value without sourceId+url, value with "insufficient", null without "insufficient", fallback without origin → errors', () => {
  const base = (o) => ({ 'AT-VIENNA': { currency: 'EUR', metrics: { rent_centre_1br: { recommendedValue: '1000', currency: 'EUR', unit: 'month', range: { low: null, high: null, type: null }, confidence: 'medium', confidenceReason: '', method: '', referencePeriod: null, retrievedAt: null, sourceValues: [], sourceDisagreementPercent: null, estimated: false, fallback: false, fallbackFrom: null, warnings: [], ...o } } } });
  assert.match(validateLatest(base({})).errors.join(), /without a traceable sourceValue/);
  assert.match(validateLatest(base({ recommendedValue: null })).errors.join(), /requires confidence "insufficient"/);
  assert.match(validateLatest(base({ confidence: 'insufficient' })).errors.join(), /requires recommendedValue null/);
  assert.match(validateLatest(base({ recommendedValue: null, confidence: 'insufficient', fallback: true })).errors.join(), /fallback without fallbackFrom/);
  assert.equal(validateLatest(base({ recommendedValue: null, confidence: 'insufficient' })).ok, true);
});

test('observation files (§2): decimal strings, null for missing (never "0"), url + referencePeriod required', () => {
  assert.equal(validateObservationFile(FX.data).ok, true);
  assert.equal(validateObservationFile({ sourceId: 'x', kind: 'audit' }).skipped, true);
  const bad = validateObservationFile({ sourceId: 'x', retrievedAt: '2026-12-02', observations: [obs({ locationId: 'AT-VIENNA', metric: 'rent_1br', value: '0', currency: 'EUR', referencePeriod: '2024' }), obs({ locationId: 'AT-VIENNA', metric: 'rent_1br', value: 1000, currency: 'EUR', referencePeriod: '2024', url: '' })] });
  assert.match(bad.errors.join(), /value: zero/);
  assert.match(bad.errors.join(), /not a decimal string/);
  assert.match(bad.errors.join(), /url: missing/);
});

test('consolidate: latest value per source, median across sources, FX via ECB (latest period), geo preference, traceable output', () => {
  const r = consolidate({ files: baseFiles(), locations: LOCS, date: '2026-12-03', generatedAt: '2026-12-03T00:00:00Z' });
  assert.equal(r.ok, true, r.reasons.join());
  assert.equal(validateLatest(r.latest).ok, true, validateLatest(r.latest).errors.join());
  const v = r.latest['AT-VIENNA'].metrics.rent_centre_1br;
  assert.equal(v.recommendedValue, '1050.00', 'median(1000 [2026-11, src-a latest], 1100 [src-b])');
  assert.deepEqual(v.sourceValues.map((s) => [s.sourceId, s.value, s.url]), [['src-a', '1000.00', URL1], ['src-b', '1100.00', URL1]]);
  assert.equal(v.sourceDisagreementPercent, '9.5');
  assert.equal(v.confidence, 'high');
  assert.deepEqual(v.range, { low: null, high: null, type: null }, 'multi-source → no published range');
  assert.equal(v.referencePeriod, '2026-11');
  assert.match(v.method, /^\[placeholder\]/);
  const ny = r.latest['US-NEW-YORK'].metrics.rent_centre_1br;
  assert.equal(ny.recommendedValue, '3750.00', '3000 EUR × 1.25 (Nov rate, not Oct)');
  assert.equal(ny.sourceValues[0].originalCurrency, 'EUR');
  assert.equal(ny.currency, 'USD');
  assert.equal(ny.range.type, null);
  const rome = r.latest['IT-ROME'].metrics.rent_centre_1br;
  assert.deepEqual([rome.fallback, rome.confidence], [true, 'low'], 'country-level data is a fallback with low confidence');
  assert.equal(rome.stale, true, 'annual 2024 > 18 months');
  assert.equal(r.latest['IT-ROME'].metrics.internet, undefined, 'null observation never becomes a value');
  assert.equal(r.latest['XX-NOWHERE'], undefined, 'only mission locations');
  assert.equal(r.latest['AT-VIENNA'].metrics.idx_col_ex_rent.recommendedValue, '65.4');
  assert.equal(r.latest['AT-VIENNA'].metrics.fx_USD_per_EUR, undefined, 'fx only used for conversion');
  assert.equal(r.latest._meta.methodology.placeholder, true);
  assert.equal(DEFAULT_METHODOLOGY.placeholder, true);
});

test('consolidate: implausible values (absolute bounds) excluded and counted; too many → refused', () => {
  const files = baseFiles();
  files[1].data.observations.push(obs({ locationId: 'IT-ROME', metric: 'rent_outside_1br', value: '250000', currency: 'EUR', referencePeriod: '2026-11' }));
  const r = consolidate({ files, locations: LOCS, date: '2026-12-03' });
  assert.equal(r.latest['IT-ROME'].metrics.rent_outside_1br, undefined);
  assert.ok(r.changes.implausible.some((x) => x.startsWith('IT-ROME.rent_outside_1br')));
  assert.equal(r.ok, false, 'one implausible of 7 candidates > 5%');
  assert.match(r.reasons.join(), /implausible share/);
});

test('consolidate: refuses to overwrite the last valid latest.json on coverage drop; writes only changes/<date>.json', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'mkt-'));
  const first = consolidate({ files: baseFiles(), locations: LOCS, date: '2026-12-03' });
  assert.deepEqual(writeResult(first, dir, '2026-12-03').written, ['latest', 'history', 'changes']);
  const good = readFileSync(path.join(dir, 'latest.json'), 'utf8');
  assert.equal(readFileSync(path.join(dir, 'history', '2026-12-03.json'), 'utf8'), good);
  // next run: one source failed (invalid JSON) → most values disappear
  const files = [FX, { file: 'src/data/market/sources/src-a/x.json', error: 'invalid JSON: Unexpected token' }, baseFiles()[2]];
  const r = consolidate({ files, locations: LOCS, date: '2026-12-04', previous: JSON.parse(good) });
  assert.equal(r.ok, false);
  assert.match(r.reasons.join(), /coverage drop/);
  assert.deepEqual(writeResult(r, dir, '2026-12-04').written, ['changes']);
  assert.equal(readFileSync(path.join(dir, 'latest.json'), 'utf8'), good, 'last valid latest.json untouched');
  assert.ok(!existsSync(path.join(dir, 'history', '2026-12-04.json')));
  const ch = JSON.parse(readFileSync(path.join(dir, 'changes', '2026-12-04.json'), 'utf8'));
  assert.equal(ch.refused, true);
  assert.deepEqual(ch.failedSources, [{ file: 'src/data/market/sources/src-a/x.json', sourceId: null, error: 'invalid JSON: Unexpected token' }]);
  assert.ok(ch.removedMetrics.includes('AT-VIENNA.idx_col_ex_rent'));
});

test('consolidate: change report lists updated cities and significant changes; methodology.json overrides placeholder rules', () => {
  const prev = consolidate({ files: baseFiles(), locations: LOCS, date: '2026-12-03' }).latest;
  const files = baseFiles();
  files[2].data.observations[0].value = '1400'; // src-b Vienna 1100 → 1400 ⇒ median 1200 (+14%)
  const r = consolidate({ files, locations: LOCS, date: '2026-12-04', previous: prev, methodology: { version: 'test-1', placeholder: false, significantChangePercent: 5 } });
  assert.equal(r.ok, true, r.reasons.join());
  assert.deepEqual(r.changes.citiesUpdated, ['AT-VIENNA']);
  assert.deepEqual(r.changes.significantChanges.map((x) => [x.locationId, x.metric, x.from, x.to]), [['AT-VIENNA', 'rent_centre_1br', '1050.00', '1200.00']]);
  assert.deepEqual(r.latest._meta.methodology, { version: 'test-1', placeholder: false });
  assert.doesNotMatch(r.latest['AT-VIENNA'].metrics.rent_centre_1br.method, /placeholder/);
});

test('missionLocations: 80 mission cities with funding currency', async () => {
  const normative = (await import('../../src/data/normative-data.json', { with: { type: 'json' } })).default;
  const m = missionLocations(normative);
  assert.equal(m.size, 80);
  assert.equal(m.get('AT-VIENNA').currency, 'EUR');
});

test('latestToMarketData: backward-compatible MarketData v2 + metricDetails (confidence, range type, sources, period, fallback)', () => {
  const { latest } = consolidate({ files: baseFiles(), locations: LOCS, date: '2026-12-03', generatedAt: '2026-12-03T00:00:00Z' });
  const md = latestToMarketData(latest, 'AT-VIENNA', 'EUR', { now: Date.parse('2026-12-03T00:00:00Z') });
  assert.ok(validateMarketData(md).ok, validateMarketData(md)?.errors?.join());
  assert.deepEqual(md.rent.items.centre_1br, { average: '1050.00', low: null, high: null });
  assert.equal(md.rent.items.outside_1br, null, 'missing → null');
  assert.equal(md.indices.costOfLiving, '65.4');
  assert.deepEqual(md.rent.provenance, { id: 'consolidated', retrievedAt: '2026-12-01', referencePeriod: '2026-11', frequency: 'monthly' });
  const d = md.metricDetails.rent_centre_1br;
  assert.equal(d.confidence, 'high');
  assert.deepEqual(d.sources.map((s) => s.sourceId), ['src-a', 'src-b']);
  assert.equal(d.fallback, null);
  assert.equal(md.fallback, undefined);
  assert.equal(latestToMarketData(latest, 'AT-VIENNA', 'USD'), null, 'no currency conversion in the adapter');
  assert.equal(latestToMarketData(latest, 'XX-NOWHERE', 'EUR'), null);
  // single source with published min–max range → Price.low/high; capital fallback → explicit flags
  const one = { _meta: latest._meta, 'VA-VATICAN-CITY': { currency: 'EUR', metrics: { rent_centre_1br: { ...latest['AT-VIENNA'].metrics.rent_centre_1br,
    recommendedValue: '1000.00', range: { low: '800.00', high: '1300.00', type: 'published-min-max' }, sourceValues: [latest['AT-VIENNA'].metrics.rent_centre_1br.sourceValues[0]],
    confidence: 'low', fallback: true, fallbackFrom: 'IT-ROME' } } } };
  const vat = latestToMarketData(one, 'VA-VATICAN-CITY', 'EUR', { now: Date.parse('2026-12-03T00:00:00Z') });
  assert.ok(validateMarketData(vat).ok, validateMarketData(vat)?.errors?.join());
  assert.deepEqual(vat.rent.items.centre_1br, { average: '1000.00', low: '800.00', high: '1300.00' });
  assert.equal(vat.resolvedLocation.matchStatus, 'capital-fallback');
  assert.deepEqual(vat.fallback, { kind: 'capital', fromLocationId: 'IT-ROME', fromCity: 'რომი', blocks: ['rent'] });
  assert.equal(vat.rent.fallback, true);
  assert.ok(vat.warnings.some((w) => w.code === 'low_confidence'));
  assert.ok(vat.warnings.some((w) => w.code === 'range_is_not_confidence_interval'));
  // annual source older than 18 months → stale block
  const rome = latestToMarketData(latest, 'IT-ROME', 'EUR', { now: Date.parse('2026-12-03T00:00:00Z') });
  assert.ok(validateMarketData(rome).ok);
  assert.equal(rome.rent.status, 'stale');
  assert.ok(rome.warnings.some((w) => w.code === 'stale_data'));
  // insufficient → null, never 0
  const ins = structuredClone(one); Object.assign(ins['VA-VATICAN-CITY'].metrics.rent_centre_1br, { recommendedValue: null, confidence: 'insufficient' });
  assert.equal(latestToMarketData(ins, 'VA-VATICAN-CITY', 'EUR'), null);
  for (const k of Object.keys(LATEST_METRIC_MAP)) assert.match(k, /^[a-z0-9_]+$/);
});

test('validate.mjs CLI-style: a written latest.json from consolidate validates', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'mkt-'));
  mkdirSync(dir, { recursive: true });
  const r = consolidate({ files: baseFiles(), locations: LOCS, date: '2026-12-03' });
  writeFileSync(path.join(dir, 'latest.json'), JSON.stringify(r.latest));
  assert.equal(validateLatest(JSON.parse(readFileSync(path.join(dir, 'latest.json'), 'utf8'))).ok, true);
});
