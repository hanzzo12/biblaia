// @ts-check
/**
 * ოფიციალური ბაზის (src/data/market/runtime.json — latest.json-ის ქვესიმრავლე, მხოლოდ გავრცელებადი წყაროები) და Numbeo-ს
 * (runtime: KV / შენახული ასლები) შერწყმა methodology.json-ის წესებით. ერთი სუფთა მოდული — Worker (/api/market) და ოფლაინ
 * HTML (main.js) ერთსა და იმავე `buildMarketData`-ს იძახებენ (tests/providers/market-db.test.js — თანხვედრის ტესტი).
 *
 * შედეგი — MarketData v2 (თავსებადი) + დამატებით:
 *   rent.recommended = { rent_1br, rent_2br, rent_3br }: Price|null — რეკომენდებული ქირა საძინებლების მიხედვით;
 *   budget — ერთი ზრდასრულის რეკომენდებული ხარჯი (single) და 2 ზრდ. + 2 ბავშვი (family4 = single × მასშტაბი);
 *   metricDetails[<მეტრიკა>] = { recommendedValue, currency, unit, confidence, confidenceReason, range{low,high,type}, referencePeriod,
 *     retrievedAt, sourceValues[{ sourceId, value, currency, referencePeriod, retrievedAt, url, geoMatch, role? }], sourceDisagreementPercent,
 *     estimated, fallback, fallbackFrom?, incompatible?, warnings }.
 * Numbeo-ს მნიშვნელობები აქ მხოლოდ გაშვებისას ჩნდება (ლიცენზია) — რეპოს ფაილებში არ იწერება.
 */
import { MARKET_SCHEMA_VERSION, NUMBEO_BASELINE_KA, STATUSES_WITH_VALUE, validateMarketData, overallStatus, isPositiveDecimalString } from './market-contract.js';
import { snapshotEntryToMarketData } from './snapshot.js';
import { apifySnapshotEntryToMarketData } from './apify-snapshot.js';
import { composeMarketData, capitalFor, refreshFallback } from './resolve.js';
import { applyEstimatedBudget } from './budget.js';
import { applyStaleness, ensureProvenance, makeProvenance, capitalFallbackOf, isStale, BLOCKS } from './quality.js';
import methodologyFile from '../data/market/methodology.json' with { type: 'json' };

export const METHODOLOGY = methodologyFile;
/** Numbeo single → ოფიციალური დონე: მედიანა 1.71 (32 ქალაქი, methodology.categories.livingExRent.crossCheck). */
export const NUMBEO_LIVING_CALIBRATION = String(/** @type {any} */ (methodologyFile.categories.livingExRent).calibrationFactor ?? '1.71');
export const CONFIDENCE_LABELS_KA = Object.freeze({ high: 'მაღალი', medium: 'საშუალო', low: 'დაბალი', insufficient: 'არასაკმარისი' });
const RANK = { insufficient: 0, low: 1, medium: 2, high: 3 };
/** @param {string} a @param {string} b */
const minConf = (a, b) => (RANK[/** @type {keyof typeof RANK} */ (a)] <= RANK[/** @type {keyof typeof RANK} */ (b)] ? a : b);

/* ------------------------------------------------------------ exact decimals */
/** @param {string} d @returns {[bigint, bigint]} */
const rat = (d) => { const [i, f = ''] = String(d).split('.'); return [BigInt(i + f), 10n ** BigInt(f.length)]; };
/** @param {[bigint, bigint]} r @returns {string|null} */
function round2([num0, den]) { const num = num0 * 100n; let n = num / den; if ((num % den) * 2n >= den) n += 1n; return n <= 0n ? null : `${n / 100n}.${(n % 100n).toString().padStart(2, '0')}`; }
/** @param {string} a @param {string} b */
const mul2 = (a, b) => { const x = rat(a); const y = rat(b); return round2([x[0] * y[0], x[1] * y[1]]); };
/** |a/b − 1| × 100, 1 ათწილადი. @param {string} a @param {string} b */
const diffPct = (a, b) => Math.round(Math.abs(Number(a) / Number(b) - 1) * 1000) / 10;

/**
 * ოჯახის მასშტაბი f(a, c) = 1 + adultWeight × (a − 1) + childWeight × c (ზუსტი ათწილადი). a ≥ 1.
 * @param {number} adults @param {number} children @param {any} [methodology]
 */
export function householdFactor(adults, children, methodology = METHODOLOGY) {
  const hs = methodology.householdScale;
  const a = Math.max(1, Math.floor(adults)); const c = Math.max(0, Math.floor(children));
  const key = compositionKey(a, c);
  if (key && hs.compositions?.[key]) return hs.compositions[key]; // methodology.json — ერთადერთი წყარო
  const [aw, ad] = rat(hs.adultWeight); const [cw, cd] = rat(hs.childWeight);
  const den = ad * cd;
  const num = den + aw * cd * BigInt(a - 1) + cw * ad * BigInt(c);
  const s = num * 100n / den; // 2 ათწილადი (წონები 2 ათწილადიანია → ზუსტი)
  return `${s / 100n}.${(s % 100n).toString().padStart(2, '0')}`;
}
/** (ზრდასრული, ბავშვი) → methodology.householdScale.compositions-ის გასაღები ("1a", "2a1c", …) ან null. @param {number} a @param {number} c */
export function compositionKey(a, c) { return a >= 1 && a <= 9 && c >= 0 && c <= 9 ? `${a}a${c ? `${c}c` : ''}` : null; }

/**
 * ოჯახის შემადგენლობა: ზრდასრული = მოსამსახურე + მეუღლე + 18+ წევრი; ბავშვი = < 18 (methodology.householdScale.childAge).
 * ასაკი უცნობია → მეუღლე ზრდასრულია, შვილი — ბავშვი, სხვა — ზრდასრული.
 * @param {{ role: string, age?: number|null }[]} members
 */
export function householdOf(members) {
  let adults = 1; let children = 0;
  for (const m of members || []) {
    const age = typeof m.age === 'number' && Number.isFinite(m.age) ? m.age : null;
    const child = age !== null ? age < 18 : m.role === 'child';
    if (child) children++; else adults++;
  }
  return { adults, children };
}

/* ------------------------------------------------------------ helpers */
/** @param {any} b */
const hasValue = (b) => !!b && STATUSES_WITH_VALUE.includes(b.status);
/** @param {any} md */
const numbeoSv = (md, value, metric) => ({
  sourceId: 'numbeo', value, currency: md.currency, referencePeriod: null,
  retrievedAt: (md[metric]?.provenance?.retrievedAt) ?? (typeof md.fetchedAt === 'string' ? md.fetchedAt.slice(0, 10) : null),
  url: md.provider?.sourceUrl ?? 'https://www.numbeo.com/cost-of-living/', geoMatch: md[metric]?.fallback === true || md.resolvedLocation?.matchStatus === 'capital-fallback' ? 'capital' : 'exact',
});
/** official runtime metric → sourceValues (კომპაქტური). @param {any} m */
const officialSv = (m) => (m.sourceValues || []).map((/** @type {any} */ s) => ({
  sourceId: s.sourceId, value: s.value ?? null, currency: s.currency ?? null, referencePeriod: s.referencePeriod ?? null, retrievedAt: s.retrievedAt ?? null,
  url: s.url ?? null, geoMatch: s.geoMatch ?? null, ...(s.role ? { role: s.role } : {}),
}));
/** @param {any} m */
const detailFromOfficial = (m, extra = {}) => ({
  recommendedValue: m.recommendedValue ?? null, currency: m.currency ?? null, unit: m.unit ?? null, confidence: m.confidence,
  confidenceReason: m.confidenceReason ?? '', method: m.method ?? null, range: m.range ?? { low: null, high: null, type: null },
  referencePeriod: m.referencePeriod ?? null, retrievedAt: m.retrievedAt ?? null, sourceValues: officialSv(m),
  sourceDisagreementPercent: m.sourceDisagreementPercent ?? null, estimated: !!m.estimated, fallback: !!m.fallback,
  ...(m.fallbackFrom ? { fallbackFrom: m.fallbackFrom } : {}), ...(m.base ? { base: m.base } : {}), stale: !!m.stale, warnings: [...(m.warnings || [])], ...extra,
});
/**
 * Numbeo-ს ერთი თანხის სანდოობა (methodology.categories.rentCentreOutside.confidence): medium, თუ high/low ≤ 2.5 და ქალაქის
 * საკუთარია; სხვაგვარად low; დედაქალაქი → insufficient; მოძველებული → low; ზედა ზღვარი numbeoNoDateConfidenceCap.
 * @param {any} md @param {string} block @param {any} price @param {any} methodology
 */
function numbeoConfidence(md, block, price, methodology) {
  if (md[block]?.fallback === true || md.resolvedLocation?.matchStatus === 'capital-fallback') return { c: 'insufficient', why: 'capital-city data shown as a scenario, not this city' };
  if (md[block]?.status === 'stale') return { c: 'low', why: 'crowd-sourced, stale' };
  const lo = price && typeof price === 'object' ? Number(price.low) : NaN; const hi = price && typeof price === 'object' ? Number(price.high) : NaN;
  const narrow = lo > 0 && hi > 0 && hi / lo <= 2.5;
  const cap = methodology.freshness?.numbeoNoDateConfidenceCap ?? 'medium';
  return narrow ? { c: minConf('medium', cap), why: 'crowd-sourced (Numbeo), own city, narrow range (high/low ≤ 2.5)' } : { c: 'low', why: price && typeof price === 'object' && lo > 0 ? 'crowd-sourced (Numbeo), wide range (high/low > 2.5)' : 'crowd-sourced (Numbeo), no range' };
}
/** @param {any} p */
const rangeOf = (p) => (p && typeof p === 'object' && (p.low || p.high) ? { low: p.low ?? null, high: p.high ?? null, type: 'published-min-max' } : { low: null, high: null, type: null });

/** ცარიელი MarketData (ოფიციალური მონაცემის ქალაქისთვის Numbeo-ს გარეშე). @param {string} locationId @param {string} currency */
function skeleton(locationId, currency) {
  const cc = /^([A-Z]{2})-/.exec(locationId);
  return {
    schemaVersion: MARKET_SCHEMA_VERSION, requestedLocationId: locationId,
    resolvedLocation: { city: null, countryCode: cc ? cc[1] : null, providerCity: null, matchStatus: 'exact' },
    provider: { id: 'market-consolidated', name: 'ოფიციალური წყაროები', via: null, sourceUrl: null, attribution_ka: 'წყარო: Eurostat, ECB (ოფიციალური სტატისტიკა)' },
    currency, status: 'not_found',
    rent: { status: 'not_found', items: { centre_1br: null, outside_1br: null, centre_3br: null, outside_3br: null }, rentIndex: null },
    utilities: { status: 'not_found', basic85m2: null, internet: null },
    groceries: { status: 'not_found', basketItemsSum: null, itemsCounted: 0, itemsMissing: 0, groceriesIndex: null },
    restaurants: { status: 'not_found', inexpensiveMeal: null, midRangeForTwo: null, restaurantIndex: null },
    indices: { costOfLiving: null, rent: null, groceries: null, restaurants: null, costOfLivingPlusRent: null, baseline: NUMBEO_BASELINE_KA, status: 'not_found', period: null },
    fetchedAt: null, sourceUpdatedAt: null, cache: { state: 'snapshot', expiresAt: null }, warnings: [],
  };
}

/**
 * შერწყმა. @param {any} official runtime.json[locationId] ან null @param {any} numbeoMd შედგენილი Numbeo MarketData ან null
 * @param {any} methodology @param {number|null|undefined} now
 * @param {{ locationId: string, currency: string }} ctx
 * @returns {any|null}
 */
export function mergeWithNumbeo(official, numbeoMd, methodology = METHODOLOGY, now = null, ctx) {
  const off = official && official.currency === ctx.currency ? official.metrics || {} : {};
  const hasOff = Object.values(off).some((m) => /** @type {any} */ (m)?.recommendedValue != null);
  if (!numbeoMd && !hasOff) return null;
  /** @type {any} */
  const md = numbeoMd ? structuredClone(numbeoMd) : skeleton(ctx.locationId, ctx.currency);
  if (!numbeoMd) md.fetchedAt = `${Object.values(off).map((/** @type {any} */ m) => m.retrievedAt).filter(Boolean).sort().pop() ?? '1970-01-01'}T00:00:00Z`;
  delete md.metricDetails;
  /** @type {Record<string, any>} */
  const details = {};
  const N = numbeoMd ? md : null;
  const whole = md.resolvedLocation?.matchStatus === 'capital-fallback';
  const capInfo = capitalFor(ctx.locationId);
  const fbFrom = md.resolvedLocation?.fallbackFrom?.locationId ?? capInfo?.locationId ?? null;
  const bands = methodology.categories.rent.agreementBands;

  // ---------- ქირა (rent_1br/2br/3br): Eurostat (ინდექსირებული) ↔ Numbeo ცენტრი
  /** @type {Record<string, any>} */
  const recommended = { rent_1br: null, rent_2br: null, rent_3br: null };
  for (const n of [1, 2, 3]) {
    const key = `rent_${n}br`;
    const o = off[key] && off[key].recommendedValue ? off[key] : null;
    const np = N && n !== 2 ? N.rent?.items?.[`centre_${n}br`] ?? null : null;
    const nOwn = np && !(N.rent.fallback === true || whole);
    /** @type {any} */
    let d = null;
    if (o) {
      d = detailFromOfficial(o);
      if (np && nOwn) {
        const diff = diffPct(o.recommendedValue, np.average);
        d.sourceValues.push({ ...numbeoSv(N, np.average, 'rent'), role: 'cross-check' });
        d.sourceDisagreementPercent = String(diff);
        const c = diff <= bands.highMaxDiffPct ? 'high' : diff <= bands.mediumMaxDiffPct ? 'medium' : 'low';
        d.confidence = o.stale ? 'low' : c;
        d.confidenceReason = `Eurostat (official, exact) vs Numbeo centre: ${diff}% apart (${c === 'high' ? `≤ ${bands.highMaxDiffPct}%` : c === 'medium' ? `≤ ${bands.mediumMaxDiffPct}%` : `> ${bands.mediumMaxDiffPct}%; Eurostat kept`})`;
      } else if (np) d.warnings.push('numbeo_not_compared: capital-city data');
      recommended[key] = { average: o.recommendedValue, low: null, high: null };
    } else if (np) {
      const nc = numbeoConfidence(N, 'rent', np, methodology);
      d = {
        recommendedValue: np.average, currency: N.currency, unit: 'month', confidence: nc.c, confidenceReason: `${nc.why}; no official survey for this city`,
        method: 'Numbeo centre (runtime)', range: rangeOf(np), referencePeriod: null, retrievedAt: numbeoSv(N, np.average, 'rent').retrievedAt,
        sourceValues: [{ ...numbeoSv(N, np.average, 'rent'), role: 'primary' }], sourceDisagreementPercent: null, estimated: false,
        fallback: !nOwn, ...(nOwn ? {} : { fallbackFrom: fbFrom }), stale: N.rent.status === 'stale', warnings: [],
      };
      recommended[key] = { average: np.average, low: np.low ?? null, high: np.high ?? null };
    }
    if (d) details[key] = d;
  }
  if (Object.values(recommended).some(Boolean)) {
    md.rent.recommended = recommended;
    if (!hasValue(md.rent)) md.rent.status = 'cached';
    if (!md.rent.provenance && off.rent_1br) { const p = makeProvenance('eurostat-prc_colc_rents', off.rent_1br.retrievedAt, null, 'annual'); if (p) md.rent.provenance = p; }
  }

  // ---------- ცხოვრების ხარჯი (budget_ex_rent_1a): ოფიციალური ↔ Numbeo single × 1.71
  const k = NUMBEO_LIVING_CALIBRATION;
  const ob = off.budget_ex_rent_1a && off.budget_ex_rent_1a.recommendedValue ? off.budget_ex_rent_1a : null;
  const b = N && hasValue(N.budget) && N.budget.single ? N.budget : null;
  const bKind = !b ? null : b.fallback === true || whole ? 'capital' : b.basis === 'estimated-from-index' ? 'index' : 'own';
  const nCal = b ? mul2(b.single.average, k) : null;
  const nBudgetProv = b?.provenance ?? null; const nBudgetStale = b?.status === 'stale';
  const nSv = b ? { ...numbeoSv(N, b.single.average, 'budget'), role: 'cross-check', notes: `Numbeo single × ${k} = ${nCal}${bKind === 'index' ? ' (Numbeo budget estimated from its index)' : ''}` } : null;
  /** @type {any} */
  let bd = null;
  // EU-ის გარეთ (prc_colc_ext) კოეფიციენტი მხოლოდ გადამოწმებაა (methodology.categories.livingExRent.nonEu, D4)
  const ext = ob ? (ob.warnings || []).some((/** @type {string} */ w) => w.startsWith('cc_outside_eu')) : false;
  const cmpOk = !!(b && nCal && (bKind === 'own' || bKind === 'index'));
  const ratio = ob && cmpOk ? Math.abs(Number(ob.recommendedValue) / Number(nCal) - 1) : null;
  const pct = ratio === null ? null : String(Math.round(ratio * 1000) / 10);
  const incompatible = () => ({
    recommendedValue: null, confidence: 'insufficient', incompatible: true, sourceDisagreementPercent: pct,
    confidenceReason: `official (${ob.recommendedValue}) and calibrated Numbeo (${nCal}${bKind === 'index' ? ', Numbeo budget estimated from its index' : ''}) differ by more than 100% — incompatible (exchange-rate regime or expatriate basket?)`,
    alternatives: [{ sourceId: ob.sourceValues?.[0]?.sourceId ?? 'eurostat', value: ob.recommendedValue }, { sourceId: 'numbeo', value: nCal }],
  });
  if (ob && !ext) {
    // EU: ოფიციალური — ძირითადი; Numbeo × k — გადამოწმება. > 100% → შეუთავსებელი ყველა შემთხვევაში (D1), მათ შორის ინდექსით შეფასებულ Numbeo-ზე.
    bd = detailFromOfficial(ob);
    if (cmpOk) {
      bd.sourceValues.push(nSv); bd.sourceDisagreementPercent = pct;
      if (/** @type {number} */ (ratio) > 1) Object.assign(bd, incompatible());
      else if (bKind === 'index') { bd.confidence = ob.stale || ob.confidence === 'low' ? 'low' : 'medium'; bd.confidenceReason = `official; Numbeo budget estimated from its index (${pct}% apart) — not an independent confirmation`; }
      else if (/** @type {number} */ (ratio) <= 0.35) { bd.confidence = ob.stale || ob.confidence === 'low' ? 'low' : 'high'; bd.confidenceReason = `official (EU coefficient) and calibrated Numbeo agree (${pct}% ≤ 35%)`; }
      else { bd.confidence = ob.stale || ob.confidence === 'low' ? 'low' : 'medium'; bd.confidenceReason = `official and calibrated Numbeo differ by ${pct}% (> 35%); official kept`; }
    } else if (nSv) { bd.sourceValues.push(nSv); bd.warnings.push('numbeo_not_compared: capital-city data'); }
  } else if (ob && ext) {
    // EU-ის გარეთ: რეკომენდებული = Numbeo single × k; ოფიციალური — მხოლოდ გადამოწმება
    const offSv = { ...detailFromOfficial(ob).sourceValues[0], role: 'cross-check', notes: `official coefficient path ${ob.recommendedValue} (expatriate basket at the official exchange rate)` };
    if (cmpOk && /** @type {number} */ (ratio) > 1) {
      bd = { ...detailFromOfficial(ob), ...incompatible(), sourceValues: [{ ...nSv, role: 'cross-check' }, offSv], estimated: true };
    } else if (cmpOk) {
      const c = bKind === 'own' && /** @type {number} */ (ratio) <= 0.35 ? 'medium' : 'low';
      bd = {
        recommendedValue: nCal, currency: N.currency, unit: 'month', confidence: nBudgetStale ? 'low' : c,
        confidenceReason: `outside the EU: calibrated Numbeo (Numbeo single × ${k}${bKind === 'index' ? ', Numbeo budget estimated from its index' : ''}); official coefficient ${pct}% apart (cross-check only)`,
        method: `Numbeo single × ${k} (methodology livingExRent.nonEu)`, range: { low: null, high: null, type: null }, referencePeriod: null, retrievedAt: nSv?.retrievedAt ?? null,
        sourceValues: [{ ...nSv, role: 'primary' }, offSv], sourceDisagreementPercent: pct, estimated: true, fallback: false, stale: nBudgetStale, warnings: [],
      };
    } else {
      // Numbeo-ს საკუთარი ბიუჯეტი არ არის → ოფიციალური კოეფიციენტი, low, გაფრთხილებით
      bd = detailFromOfficial(ob, { confidence: 'low', confidenceReason: 'outside the EU and no Numbeo budget for this city to cross-check: official coefficient shown at low confidence (expatriate basket at the official exchange rate)' });
      if (nSv) { bd.sourceValues.push(nSv); bd.warnings.push('numbeo_not_compared: capital-city data'); }
    }
  } else if (b && nCal) {
    const conf = bKind === 'capital' ? 'insufficient' : 'low';
    bd = {
      recommendedValue: nCal, currency: N.currency, unit: 'month', confidence: conf,
      confidenceReason: bKind === 'capital' ? 'only capital-city data (scenario)' : bKind === 'index' ? 'no official coefficient; Numbeo budget estimated from its index × calibration' : 'no official coefficient; Numbeo single × calibration (estimated)',
      method: `Numbeo single × ${k} (methodology: official/Numbeo median, 32 cities)`, range: { low: null, high: null, type: null },
      referencePeriod: null, retrievedAt: nSv?.retrievedAt ?? null, sourceValues: [{ ...nSv, role: 'primary' }], sourceDisagreementPercent: null,
      estimated: true, fallback: bKind === 'capital', ...(bKind === 'capital' ? { fallbackFrom: fbFrom } : {}), stale: nBudgetStale, warnings: [],
    };
  } else {
    bd = { recommendedValue: null, currency: ctx.currency, unit: 'month', confidence: 'insufficient', confidenceReason: 'no official coefficient and no Numbeo budget for this city',
      method: null, range: { low: null, high: null, type: null }, referencePeriod: null, retrievedAt: null, sourceValues: [], sourceDisagreementPercent: null, estimated: false, fallback: false, stale: false, warnings: [] };
  }
  const officialPrimary = !!ob && bd.recommendedValue === ob.recommendedValue && bd.sourceValues[0]?.sourceId !== 'numbeo';
  details.budget_ex_rent_1a = bd;
  // D6: ოფიციალური შემადგენლობები (ზუსტი მნიშვნელობიდან, consolidate.mjs) — მხოლოდ მაშინ, როცა 1a-ც ოფიციალურია
  if (officialPrimary) for (const [mk, m] of Object.entries(off)) if (/^budget_ex_rent_(?!1a$)/.test(mk) && /** @type {any} */ (m).recommendedValue) details[mk] = detailFromOfficial(m, { confidence: bd.confidence, confidenceReason: bd.confidenceReason });
  // MarketData.budget (თავსებადობა): single = 1 ზრდასრული, family4 = 2 ზრდ. + 2 ბავშვი (მასშტაბით)
  const v1 = bd.recommendedValue;
  if (v1 && bd.confidence !== 'insufficient') {
    const f4 = householdFactor(2, 2, methodology);
    const fam4 = details.budget_ex_rent_2a2c?.recommendedValue ?? mul2(v1, f4);
    md.budget = {
      status: bd.stale ? 'stale' : 'cached', single: { average: v1, low: null, high: null }, family4: { average: fam4, low: null, high: null },
      sourceUpdatedAt: officialPrimary && /^\d{4}(-\d{2})?$/.test(String(ob.referencePeriod)) ? ob.referencePeriod : null,
      source: officialPrimary ? 'consolidated' : 'snapshot', basis: officialPrimary ? 'official' : bKind === 'index' ? 'estimated-from-index' : 'numbeo-calibrated', estimated: !officialPrimary,
      ...(officialPrimary ? {} : bKind === 'capital' ? { fallback: true } : {}),
    };
    const prov = officialPrimary ? makeProvenance(ob.sourceValues?.[0]?.sourceId ?? 'consolidated', ob.retrievedAt, ob.referencePeriod, /S[12]$/.test(String(ob.referencePeriod)) ? 'semiannual' : 'annual')
      : nBudgetProv;
    if (prov) md.budget.provenance = prov;
  } else if (md.budget) {
    // არასაკმარისი/შეუთავსებელი → არ აკლდება; ალტერნატივები metricDetails-შია
    md.budget = { status: 'not_found', single: null, family4: null, sourceUpdatedAt: null, source: 'snapshot', basis: 'numbeo', estimated: false };
  }

  // ---------- Numbeo-ს სხვა მეტრიკები (runtime) — სანდოობით
  if (N) {
    const add = (/** @type {string} */ metric, /** @type {string} */ block, /** @type {any} */ price, unit = 'month') => {
      if (!price) return;
      const avg = typeof price === 'object' ? price.average : price;
      const nc = numbeoConfidence(N, block, price, methodology);
      details[metric] = {
        recommendedValue: avg, currency: N.currency, unit, confidence: nc.c, confidenceReason: nc.why, method: 'Numbeo (runtime)', range: rangeOf(price),
        referencePeriod: null, retrievedAt: numbeoSv(N, avg, block).retrievedAt, sourceValues: [{ ...numbeoSv(N, avg, block), role: 'primary' }],
        sourceDisagreementPercent: null, estimated: false, fallback: nc.c === 'insufficient', ...(nc.c === 'insufficient' ? { fallbackFrom: fbFrom } : {}), stale: N[block]?.status === 'stale', warnings: [],
      };
    };
    for (const [m, it] of [['rent_centre_1br', 'centre_1br'], ['rent_outside_1br', 'outside_1br'], ['rent_centre_3br', 'centre_3br'], ['rent_outside_3br', 'outside_3br']]) add(m, 'rent', N.rent?.items?.[it]);
    add('utilities_85m2', 'utilities', N.utilities?.basic85m2); add('internet', 'utilities', N.utilities?.internet);
    add('meal_inexpensive', 'restaurants', N.restaurants?.inexpensiveMeal, 'meal'); add('meal_midrange_2', 'restaurants', N.restaurants?.midRangeForTwo, 'meal');
    if (N.groceries?.basketItemsSum) add('groceries_items_sum', 'groceries', N.groceries.basketItemsSum, 'sum');
  }
  // ---------- ოფიციალური გადატანადი მეტრიკები (ინფორმაციისთვის / გამჭვირვალობისთვის)
  for (const [metric, m] of Object.entries(off)) {
    if (details[metric] || /^budget_ex_rent_(?!1a$)/.test(metric)) continue;
    details[metric] = detailFromOfficial(m);
  }
  md.metricDetails = details;

  // ---------- სტატუსები, ნიშნები, გაფრთხილებები
  if (!numbeoMd) md.status = overallStatus(BLOCKS.filter((x) => md[x]).map((x) => md[x].status));
  else if (!hasValue(md) && Object.values(recommended).some(Boolean)) md.status = 'partial';
  if (md.status === 'not_found' && BLOCKS.some((x) => hasValue(md[x]))) md.status = 'partial';
  const low = Object.entries(details).filter(([m, d]) => (m.startsWith('rent_') || m === 'budget_ex_rent_1a') && ['low', 'insufficient'].includes(d.confidence)).map(([m]) => m);
  md.warnings = (md.warnings || []).filter((/** @type {any} */ w) => w.code !== 'low_confidence');
  if (low.length) md.warnings.push({ code: 'low_confidence', message_ka: `დაბალი ან არასაკმარისი სანდოობა: ${low.join(', ')}`.slice(0, 300) });
  if (hasOff && md.provider && md.provider.id !== 'market-consolidated' && !String(md.provider.attribution_ka).includes('Eurostat')) md.provider = { ...md.provider, attribution_ka: `${md.provider.attribution_ka}; Eurostat, ECB (ოფიციალური)`.slice(0, 300) };
  const fb = capitalFallbackOf({ ...md, fallback: undefined });
  if (fb) md.fallback = fb; else delete md.fallback;
  const out = applyStaleness(md, now ?? undefined);
  const v = validateMarketData(out);
  return v.ok ? out : null;
}

/**
 * ცოცხალი საიტის გაყინული პასუხი (market-live-snapshot.json) → Numbeo-ს ფენა (შერწყმის არტეფაქტების გარეშე), რომ ოფლაინ
 * ხელახლა იმავე კოდით აეწყოს. დედაქალაქის მონაცემი ფენად არ გამოიყენება (ის ხელახლა მოიძებნება).
 * @param {any} md @param {{ userSnapshotDate?: string|null }} [opts]
 */
export function numbeoLayerOf(md, opts = {}) {
  if (!md || md.resolvedLocation?.matchStatus === 'capital-fallback') return null;
  const out = ensureProvenance(structuredClone(md), opts);
  delete out.metricDetails; delete out.fallback;
  if (out.rent) delete out.rent.recommended;
  for (const b of BLOCKS) if (out[b]?.fallback === true) { for (const [k, v] of Object.entries(out[b])) if (v && typeof v === 'object' && 'average' in v) out[b][k] = null; if (b === 'rent') for (const k of Object.keys(out.rent.items)) out.rent.items[k] = null; delete out[b].fallback; out[b].status = 'not_found'; }
  if (out.budget && !['numbeo', undefined].includes(out.budget.basis)) delete out.budget; // ოფიციალური/კალიბრირებული — ხელახლა გამოითვლება
  else if (out.budget && out.budget.basis === 'numbeo' && out.budget.source !== 'snapshot') delete out.budget;
  if (out.resolvedLocation) delete out.resolvedLocation.fallbackFrom;
  out.warnings = (out.warnings || []).filter((/** @type {any} */ w) => !['capital_fallback', 'low_confidence', 'stale_data', 'budget_estimated'].includes(w.code));
  for (const b of BLOCKS) if (out[b] && out[b].status === 'stale' && out.cache?.state !== 'stale') out[b].status = 'cached';
  if (out.status === 'stale' && out.cache?.state !== 'stale') out.status = 'cached';
  out.status = overallStatus(BLOCKS.filter((b) => out[b]).map((b) => out[b].status));
  return BLOCKS.some((b) => hasValue(out[b])) && validateMarketData(out).ok ? out : null;
}

/**
 * სრული აწყობა ერთ ფუნქციაში — Worker და ოფლაინ HTML ორივე ამას იძახებს:
 * Numbeo ფენები (primary → Apify-ის ასლი → მომხმარებლის ასლი → დედაქალაქი) → ბიუჯეტის შეფასება → ოფიციალურთან შერწყმა → მოძველება.
 * @param {{ locationId: string, currency: 'EUR'|'USD', primary?: any, capitalPrimary?: any, userSnapshot?: any, apifySnapshot?: any,
 *           runtime?: any, methodology?: any, now?: number|null }} p
 */
export function buildMarketData(p) {
  const layers = (/** @type {string} */ l) => ({
    apifySnapshot: p.apifySnapshot ? apifySnapshotEntryToMarketData(p.apifySnapshot, l, p.currency) : null,
    ownSnapshot: p.userSnapshot ? snapshotEntryToMarketData(p.userSnapshot, l, p.currency) : null,
  });
  const capInfo = capitalFor(p.locationId);
  const capital = capInfo ? { ...capInfo, md: composeMarketData({ locationId: capInfo.locationId, primary: p.capitalPrimary ?? null, ...layers(capInfo.locationId) }) } : null;
  const numbeo = refreshFallback(applyEstimatedBudget(composeMarketData({ locationId: p.locationId, primary: p.primary ?? null, ...layers(p.locationId), capital }), p.userSnapshot));
  const official = p.runtime && Object.prototype.hasOwnProperty.call(p.runtime, p.locationId) ? p.runtime[p.locationId] : null;
  const merged = mergeWithNumbeo(official, numbeo, p.methodology ?? METHODOLOGY, p.now ?? null, { locationId: p.locationId, currency: p.currency });
  return merged ?? (numbeo ? applyStaleness(numbeo, p.now ?? undefined) : null);
}

/**
 * ოჯახის საცხოვრებელი ხარჯი (ქირის, სწავლისა და დაზღვევის გარეშე) MarketData-დან.
 * @param {any} md @param {{ adults: number, children: number }} hh @param {any} [methodology]
 * @returns {{ value: string|null, base: string|null, factor: string, confidence: string|null, estimated: boolean, insufficient: boolean, detail: any|null }}
 */
export function householdBudget(md, hh, methodology = METHODOLOGY) {
  const d = md?.metricDetails?.budget_ex_rent_1a ?? null;
  const factor = householdFactor(hh.adults, hh.children, methodology);
  if (!d) return { value: null, base: null, factor, confidence: null, estimated: false, insufficient: false, detail: null };
  if (!isPositiveDecimalString(d.recommendedValue) || d.confidence === 'insufficient') return { value: null, base: d.recommendedValue ?? null, factor, confidence: d.confidence, estimated: !!d.estimated, insufficient: true, detail: d };
  // D6: ოფიციალური შემადგენლობის მნიშვნელობა (ზუსტიდან დამრგვალებული) — latest.json-ს ცენტამდე ემთხვევა
  const key = compositionKey(Math.max(1, hh.adults), Math.max(0, hh.children));
  const comp = key && key !== '1a' ? md.metricDetails?.[`budget_ex_rent_${key}`]?.recommendedValue : null;
  return { value: isPositiveDecimalString(comp) ? comp : mul2(d.recommendedValue, factor), base: d.recommendedValue, factor, confidence: d.confidence, estimated: !!d.estimated, insufficient: false, detail: d };
}

/** მოძველების შემოწმება ოფიციალური მეტრიკისთვის (UI-ს disclosure). @param {any} d @param {number} now */
export function detailIsStale(d, now) {
  const p = d && d.sourceValues?.[0] ? makeProvenance(d.sourceValues[0].sourceId, d.retrievedAt, d.referencePeriod, /^\d{4}$/.test(String(d.referencePeriod)) ? 'annual' : undefined) : null;
  return p ? isStale(p, now).stale : false;
}
