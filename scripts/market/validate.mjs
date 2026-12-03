#!/usr/bin/env node
// კონსოლიდირებული ბაზის (latest.json) და წყაროების დაკვირვებების ვალიდაცია — docs/market-data/contract.md §2, §4.
//   node scripts/market/validate.mjs [path/to/latest.json] [--sources] [--quiet]
// 1) JSON Schema (src/data/market/schema.json) — მცირე, დამოკიდებულების გარეშე ინტერპრეტატორით (draft 2020-12-ის ქვესიმრავლე);
// 2) მიკვლევადობა: ყოველ recommendedValue-ს ≥ 1 sourceValue (sourceId + url); null ⇔ confidence "insufficient";
//    fallback ⇒ fallbackFrom (ან country geoMatch); არცერთი რიცხვი არ არის 0 (აკლია → null);
// 3) --sources: src/data/market/sources/**/*.json დაკვირვებების ფორმატი (§2).
// გასვლის კოდი: 0 — სწორია, 1 — შეცდომებია.
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const SCHEMA_PATH = path.join(ROOT, 'src/data/market/schema.json');
export const CONFIDENCE = Object.freeze(['high', 'medium', 'low', 'insufficient']);
export const GEO_MATCH = Object.freeze(['exact', 'capital', 'region', 'country']);
export const STATS = Object.freeze(['average', 'median', 'index', 'tariff', 'price', 'computed']);

/* ------------------------------------------------------------ mini JSON Schema */

const typeOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v);
const typeOk = (v, t) => { const a = typeOf(v); return a === t || (t === 'number' && a === 'integer'); };

/**
 * JSON Schema-ს ქვესიმრავლე: $ref (#/$defs/…), type, enum, const, pattern, minLength, maxLength, minimum, required, properties,
 * patternProperties, additionalProperties (bool/schema), items, minItems, maxItems, anyOf.
 * @param {any} schema @param {any} value @param {any} [root] @param {string} [p] @param {string[]} [errors]
 * @returns {string[]}
 */
export function validateSchema(schema, value, root = schema, p = '$', errors = []) {
  if (errors.length > 500) return errors;
  if (schema === true || schema == null) return errors;
  if (schema === false) { errors.push(`${p}: not_allowed`); return errors; }
  if (schema.$ref) {
    const m = /^#\/\$defs\/(.+)$/.exec(schema.$ref);
    if (!m || !root.$defs?.[m[1]]) { errors.push(`${p}: bad_ref ${schema.$ref}`); return errors; }
    return validateSchema(root.$defs[m[1]], value, root, p, errors);
  }
  if (schema.anyOf) {
    const ok = schema.anyOf.some((s) => validateSchema(s, value, root, p, []).length === 0);
    if (!ok) errors.push(`${p}: no_anyOf_match`);
    return errors;
  }
  if (schema.type) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!types.some((t) => typeOk(value, t))) { errors.push(`${p}: type ${typeOf(value)} ∉ ${types.join('|')}`); return errors; }
  }
  if (schema.enum && !schema.enum.some((x) => x === value)) errors.push(`${p}: enum ${JSON.stringify(value)}`);
  if ('const' in schema && schema.const !== value) errors.push(`${p}: const`);
  if (typeof value === 'string') {
    if (schema.pattern && !new RegExp(schema.pattern, 'u').test(value)) errors.push(`${p}: pattern ${JSON.stringify(value).slice(0, 60)}`);
    if (schema.minLength != null && value.length < schema.minLength) errors.push(`${p}: minLength`);
    if (schema.maxLength != null && value.length > schema.maxLength) errors.push(`${p}: maxLength`);
  }
  if (typeof value === 'number' && schema.minimum != null && value < schema.minimum) errors.push(`${p}: minimum`);
  if (Array.isArray(value)) {
    if (schema.minItems != null && value.length < schema.minItems) errors.push(`${p}: minItems`);
    if (schema.maxItems != null && value.length > schema.maxItems) errors.push(`${p}: maxItems`);
    if (schema.items) value.forEach((x, i) => validateSchema(schema.items, x, root, `${p}[${i}]`, errors));
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const k of schema.required || []) if (!(k in value)) errors.push(`${p}.${k}: missing`);
    for (const [k, v] of Object.entries(value)) {
      const sub = `${p}.${k}`;
      let matched = false;
      if (schema.properties && k in schema.properties) { matched = true; validateSchema(schema.properties[k], v, root, sub, errors); }
      for (const [re, s] of Object.entries(schema.patternProperties || {})) if (new RegExp(re, 'u').test(k)) { matched = true; validateSchema(s, v, root, sub, errors); }
      if (!matched && 'additionalProperties' in schema) {
        if (schema.additionalProperties === false) errors.push(`${sub}: unknown_field`);
        else validateSchema(schema.additionalProperties, v, root, sub, errors);
      }
    }
  }
  return errors;
}

/* ------------------------------------------------------------ traceability */

const isZeroDecimal = (v) => typeof v === 'string' && /^0+(?:\.0+)?$/.test(v);
const isZeroLike = (v) => v === 0 || isZeroDecimal(v);

/**
 * latest.json: სქემა + მიკვლევადობა. @param {any} latest @param {any} [schema]
 * @returns {{ ok: boolean, errors: string[], stats: { locations: number, metrics: number, withValue: number, byConfidence: Record<string, number> } }}
 */
export function validateLatest(latest, schema = JSON.parse(readFileSync(SCHEMA_PATH, 'utf8'))) {
  const errors = validateSchema(schema, latest);
  const stats = { locations: 0, metrics: 0, withValue: 0, byConfidence: Object.fromEntries(CONFIDENCE.map((c) => [c, 0])) };
  if (!latest || typeof latest !== 'object') return { ok: false, errors: [...errors, '$: not_object'], stats };
  for (const [loc, rec] of Object.entries(latest)) {
    if (loc === '_meta' || !rec || typeof rec !== 'object') continue;
    stats.locations++;
    for (const [metric, m] of Object.entries(rec.metrics || {})) {
      const p = `${loc}.${metric}`;
      stats.metrics++;
      if (m && CONFIDENCE.includes(m.confidence)) stats.byConfidence[m.confidence]++;
      if (!m || typeof m !== 'object') continue;
      for (const f of ['recommendedValue', 'sourceDisagreementPercent']) if (isZeroLike(m[f])) errors.push(`${p}.${f}: zero (missing must be null)`);
      if (m.range && (isZeroLike(m.range.low) || isZeroLike(m.range.high))) errors.push(`${p}.range: zero (missing must be null)`);
      const svs = Array.isArray(m.sourceValues) ? m.sourceValues : [];
      svs.forEach((s, i) => { if (s && isZeroLike(s.value)) errors.push(`${p}.sourceValues[${i}].value: zero`); });
      if (m.recommendedValue !== null && m.recommendedValue !== undefined) {
        stats.withValue++;
        if (!svs.some((s) => s && typeof s.sourceId === 'string' && s.sourceId && typeof s.url === 'string' && /^https?:\/\//.test(s.url))) {
          errors.push(`${p}: recommendedValue without a traceable sourceValue (sourceId + url)`);
        }
        if (m.confidence === 'insufficient') errors.push(`${p}: confidence "insufficient" requires recommendedValue null`);
      } else if (m.confidence !== 'insufficient') errors.push(`${p}: recommendedValue null requires confidence "insufficient"`);
      if (m.fallback === true && !m.fallbackFrom && !svs.some((s) => s && s.geoMatch === 'country')) errors.push(`${p}: fallback without fallbackFrom`);
      if (m.fallback === false && m.fallbackFrom) errors.push(`${p}: fallbackFrom without fallback`);
      if (m.range && m.range.type === null && (m.range.low || m.range.high)) errors.push(`${p}.range: low/high without range.type`);
    }
  }
  return { ok: errors.length === 0, errors, stats };
}

/**
 * ერთი წყაროს ნორმალიზებული ფაილი (§2). ფაილი `observations`-ის გარეშე (მაგ. აუდიტის ანგარიში) → skipped.
 * @param {any} f @returns {{ ok: boolean, skipped: boolean, errors: string[] }}
 */
export function validateObservationFile(f) {
  const e = [];
  if (!f || typeof f !== 'object' || Array.isArray(f)) return { ok: false, skipped: false, errors: ['$: not_object'] };
  if (!Array.isArray(f.observations)) return { ok: true, skipped: true, errors: [] };
  if (!(typeof f.sourceId === 'string' && /^[a-z0-9][a-z0-9_.-]{0,63}$/.test(f.sourceId))) e.push('sourceId: invalid');
  if (!(typeof f.retrievedAt === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(f.retrievedAt))) e.push('retrievedAt: invalid');
  f.observations.forEach((o, i) => {
    const p = `observations[${i}]`;
    if (e.length > 200) return;
    if (!o || typeof o !== 'object') { e.push(`${p}: not_object`); return; }
    if (typeof o.metric !== 'string' || !/^[a-z][a-z0-9_]*$/i.test(o.metric)) e.push(`${p}.metric: invalid`);
    if (o.value === null) { /* აკლია — დასაშვებია */ } else if (typeof o.value !== 'string' || !/^\d+(?:\.\d+)?$/.test(o.value)) e.push(`${p}.value: not a decimal string`);
    else if (isZeroDecimal(o.value) && !['per_mille', 'percent', 'share'].includes(o.unit)) e.push(`${p}.value: zero (missing must be null)`); // წილი 0‰ — ნამდვილი ნული
    if (o.locationId !== null && !(typeof o.locationId === 'string' && /^[A-Z]{2}-[A-Z0-9-]+$/.test(o.locationId))) e.push(`${p}.locationId: invalid`);
    if (o.locationId !== null && !GEO_MATCH.includes(o.geoMatch)) e.push(`${p}.geoMatch: invalid`);
    if (o.value !== null && !(typeof o.url === 'string' && /^https?:\/\//.test(o.url))) e.push(`${p}.url: missing`);
    if (o.value !== null && !(typeof o.referencePeriod === 'string' && o.referencePeriod)) e.push(`${p}.referencePeriod: missing`);
    if (o.stat != null && !STATS.includes(o.stat)) e.push(`${p}.stat: invalid`);
    if (o.range && o.range.type != null && !['published-min-max', 'interquartile', 'computed-ci95'].includes(o.range.type)) e.push(`${p}.range.type: invalid`);
  });
  return { ok: e.length === 0, skipped: false, errors: e };
}

/** @param {string} dir @returns {string[]} */
export function listJson(dir) {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const n of readdirSync(dir).sort()) {
    const f = path.join(dir, n);
    if (statSync(f).isDirectory()) out.push(...listJson(f));
    else if (n.endsWith('.json')) out.push(f);
  }
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const quiet = args.includes('--quiet');
  const file = args.find((a) => !a.startsWith('--')) || path.join(ROOT, 'src/data/market/latest.json');
  let failed = false;
  if (existsSync(file)) {
    const r = validateLatest(JSON.parse(readFileSync(file, 'utf8')));
    console.log(`${r.ok ? '✓' : '✗'} ${path.relative(ROOT, file)}: ${r.stats.locations} locations, ${r.stats.metrics} metrics, ${r.stats.withValue} with value, confidence ${JSON.stringify(r.stats.byConfidence)}`);
    if (!r.ok) { failed = true; for (const e of r.errors.slice(0, quiet ? 10 : 200)) console.log(`  ${e}`); }
  } else console.log(`– ${path.relative(ROOT, file)}: not present (nothing to validate)`);
  if (args.includes('--sources')) {
    for (const f of listJson(path.join(ROOT, 'src/data/market/sources'))) {
      let j; try { j = JSON.parse(readFileSync(f, 'utf8')); } catch (e) { console.log(`✗ ${path.relative(ROOT, f)}: invalid JSON`); failed = true; continue; }
      const r = validateObservationFile(j);
      console.log(`${r.skipped ? '–' : r.ok ? '✓' : '✗'} ${path.relative(ROOT, f)}${r.skipped ? ' (no observations — skipped)' : ''}`);
      if (!r.ok) { failed = true; for (const e of r.errors.slice(0, quiet ? 5 : 50)) console.log(`  ${e}`); }
    }
  }
  process.exit(failed ? 1 : 0);
}
