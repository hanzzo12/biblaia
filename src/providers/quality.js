// @ts-check
/**
 * ბაზრის მონაცემის წარმომავლობა (provenance), მოძველება (staleness) და დედაქალაქის ნიშანი — MarketData v2-ის დამატებითი ველები.
 * სუფთა მოდული (საათი მხოლოდ პარამეტრით): ბრაუზერი, Worker, სკრიპტები.
 *
 *  - თითო ბლოკს (rent, utilities, groceries, restaurants, budget, indices) აქვს `provenance: { id, retrievedAt, referencePeriod, frequency? }`.
 *    სახელი `provenance` (და არა `source`) — რადგან `budget.source` უკვე არსებული v2 ველია ("snapshot"|"apify", contracts.md §9).
 *    ბიუჯეტი ხშირად სხვა ასლიდანაა (31.10.2026), ვიდრე ფასები (01.12.2026) — ეს ახლა ცხადად ჩანს.
 *  - მოძველება: STALENESS_RULES (ქვემოთ). მოძველებული ბლოკი → status "stale" + გაფრთხილება `stale_data`; არასოდეს „მიმდინარე“.
 *  - დედაქალაქი: ზედა დონის `fallback: { kind: "capital", fromLocationId, fromCity, blocks }` — UI აჩვენებს
 *    „დედაქალაქის მონაცემი — საორიენტაციო სცენარი“ და რანჟირებაში ცალკე ჯგუფშია.
 */
import { STATUSES_WITH_VALUE } from './market-contract.js';

export const BLOCKS = Object.freeze(['rent', 'utilities', 'groceries', 'restaurants', 'indices', 'budget']);

/** ცნობილი შიდა წყაროები (Numbeo-ს ფენები). კონსოლიდირებული წყაროები (sources.json) საკუთარ id-ს ატარებს. */
export const PROVENANCE_ID = Object.freeze({
  LIVE: 'numbeo-apify', // KV / cron / on-demand Apify
  APIFY_SNAPSHOT: 'numbeo-apify-snapshot', // src/data/market-apify-snapshot.json
  USER_SNAPSHOT: 'numbeo-user-snapshot', // src/data/market-snapshot.json (ბიუჯეტი მხოლოდ აქ)
  INDEX_ESTIMATE: 'numbeo-index-estimate', // ბიუჯეტი = NYC × ინდექსი / 100 (budget.js)
});

export const PROVENANCE_LABELS_KA = Object.freeze({
  'numbeo-apify': 'Numbeo (Apify)',
  'numbeo-apify-snapshot': 'Numbeo (Apify), შენახული ასლი',
  'numbeo-user-snapshot': 'Numbeo, შენახული ასლი',
  'numbeo-index-estimate': '≈ შეფასება Numbeo-ს ინდექსით',
});

export const BLOCK_LABELS_KA = Object.freeze({ rent: 'ქირა', utilities: 'კომუნალური', groceries: 'სურსათი', restaurants: 'რესტორნები', indices: 'ინდექსები', budget: 'თვიური ხარჯი' });

/**
 * მოძველების ზღვრები (მონაცემი; docs/market-data/contract.md):
 *  - monthly (Numbeo/Apify, ყოველთვიური წყაროები): მიღებიდან (`retrievedAt`) > 45 დღე;
 *  - quarterly: საანგარიშო პერიოდის დასრულებიდან > 9 თვე; semiannual: > 12 თვე;
 *  - annual (Eurostat, ICSC და მსგ.): საანგარიშო პერიოდის (`referencePeriod`) დასრულებიდან > 18 თვე.
 *  საანგარიშო პერიოდის უცნობობისას (არაყოველთვიური წყარო) — მიღების თარიღიდან იგივე ვადა.
 */
export const STALENESS_RULES = Object.freeze({
  monthly: Object.freeze({ maxAgeDays: 45, basis: 'retrievedAt' }),
  quarterly: Object.freeze({ maxMonthsAfterReferencePeriod: 9, basis: 'referencePeriod' }),
  semiannual: Object.freeze({ maxMonthsAfterReferencePeriod: 12, basis: 'referencePeriod' }),
  annual: Object.freeze({ maxMonthsAfterReferencePeriod: 18, basis: 'referencePeriod' }),
});
/** წყაროს სიხშირე, თუ provenance.frequency არ არის მითითებული. */
export const SOURCE_FREQUENCY = Object.freeze({
  'numbeo-apify': 'monthly', 'numbeo-apify-snapshot': 'monthly', 'numbeo-user-snapshot': 'monthly', 'numbeo-index-estimate': 'monthly',
});

export const CAPITAL_SCENARIO_LABEL_KA = 'დედაქალაქის მონაცემი — საორიენტაციო სცენარი';

const DAY_MS = 86400000;
/** @param {unknown} s */
export const dayOf = (s) => (typeof s === 'string' && /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null);
/** @param {unknown} s "YYYY-MM-DD…" → "DD.MM.YYYY" */
export const kaDate = (s) => { const d = dayOf(s); return d ? `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}` : null; };

/**
 * @param {string} id @param {unknown} retrievedAt @param {string|null} [referencePeriod] @param {string} [frequency]
 * @returns {{ id: string, retrievedAt: string, referencePeriod: string|null, frequency?: string } | null}
 */
export function makeProvenance(id, retrievedAt, referencePeriod = null, frequency) {
  const d = dayOf(retrievedAt);
  if (!d) return null;
  const rp = typeof referencePeriod === 'string' && /^\d{4}(?:-(?:0[1-9]|1[0-2]|S[12]|Q[1-4]))?$/.test(referencePeriod) ? referencePeriod : null;
  return { id, retrievedAt: d, referencePeriod: rp, ...(frequency ? { frequency } : {}) };
}

/** @param {any} b */
const hasValue = (b) => !!b && STATUSES_WITH_VALUE.includes(b.status);

/**
 * მნიშვნელობიან ბლოკებს უწერს ერთსა და იმავე წარმომავლობას (თუ უკვე არ აქვთ). ცვლის ობიექტს ადგილზე.
 * @param {any} md @param {(block: string) => any} provFor
 */
export function stampProvenance(md, provFor) {
  if (!md) return md;
  for (const k of BLOCKS) {
    const b = md[k];
    if (hasValue(b) && !b.provenance) { const p = provFor(k); if (p) b.provenance = p; }
  }
  return md;
}

/**
 * ძველი ჩანაწერების (KV-ში ძველი კოდით შენახული, market-live-snapshot.json) წარმომავლობის აღდგენა ზედა დონის ველებიდან.
 * ბიუჯეტი: Numbeo-ს რეალური → მომხმარებლის ასლი (`userSnapshotDate`); შეფასება → ინდექსი/ასლი (უფრო ძველი თარიღი).
 * ცვლის ასლს. @param {any} md @param {{ userSnapshotDate?: string|null }} [opts]
 */
export function ensureProvenance(md, opts = {}) {
  if (!md || BLOCKS.every((k) => !hasValue(md[k]) || md[k].provenance)) return md;
  const out = structuredClone(md);
  const fetched = dayOf(out.fetchedAt);
  const via = String(out.provider?.via ?? '');
  const baseId = out.cache?.state === 'snapshot' ? (/apify/i.test(via) && !/არქივ/.test(via) && via !== 'შენახული ასლი' ? PROVENANCE_ID.APIFY_SNAPSHOT : PROVENANCE_ID.USER_SNAPSHOT) : PROVENANCE_ID.LIVE;
  const userDay = dayOf(opts.userSnapshotDate) || null;
  stampProvenance(out, (k) => {
    if (k === 'indices') return makeProvenance(baseId, fetched, out.indices.period ?? null);
    if (k !== 'budget') return makeProvenance(baseId, fetched);
    const b = out.budget;
    const rp = typeof b.sourceUpdatedAt === 'string' ? b.sourceUpdatedAt.slice(0, 7) : null;
    if (b.basis === 'estimated-from-index' || b.estimated) {
      const older = [fetched, userDay].filter(Boolean).sort()[0];
      return makeProvenance(PROVENANCE_ID.INDEX_ESTIMATE, older, out.indices?.period ?? null);
    }
    return makeProvenance(PROVENANCE_ID.USER_SNAPSHOT, userDay || dayOf(b.sourceUpdatedAt) || fetched, rp);
  });
  return out;
}

/** "2024" → 2024-12-31, "2026-10" → 2026-10-31, "2026-S1" → 2026-06-30, "2026-Q3" → 2026-09-30 (UTC ms). @param {string} rp */
export function referencePeriodEnd(rp) {
  const m = /^(\d{4})(?:-(?:(\d{2})|S([12])|Q([1-4])))?$/.exec(rp);
  if (!m) return null;
  const y = +m[1];
  const endMonth = m[2] ? +m[2] : m[3] ? +m[3] * 6 : m[4] ? +m[4] * 3 : 12; // 1-based
  return Date.UTC(y, endMonth, 0); // დღე 0 → წინა თვის ბოლო დღე
}
/** @param {number} t @param {number} months */
const addMonths = (t, months) => { const d = new Date(t); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, d.getUTCDate()); };

/**
 * ერთი წარმომავლობის მოძველება. @param {{ id: string, retrievedAt: string, referencePeriod: string|null, frequency?: string }} prov
 * @param {number} now ms @returns {{ stale: boolean, rule: string, limit: string } }
 */
export function isStale(prov, now) {
  const freq = prov.frequency || /** @type {any} */ (SOURCE_FREQUENCY)[prov.id] || 'monthly';
  const rule = /** @type {any} */ (STALENESS_RULES)[freq] || STALENESS_RULES.monthly;
  const got = Date.parse(`${prov.retrievedAt}T00:00:00Z`);
  if (rule.basis === 'retrievedAt') return { stale: Number.isFinite(got) && now - got > rule.maxAgeDays * DAY_MS, rule: freq, limit: `${rule.maxAgeDays}d` };
  const end = prov.referencePeriod ? referencePeriodEnd(prov.referencePeriod) : null;
  const from = end ?? (Number.isFinite(got) ? got : null);
  return { stale: from !== null && now > addMonths(from, rule.maxMonthsAfterReferencePeriod), rule: freq, limit: `${rule.maxMonthsAfterReferencePeriod}m` };
}

/**
 * მოძველების გამოყენება: მოძველებული მნიშვნელობიანი ბლოკი → status "stale"; ზედა სტატუსი ხელახლა; გაფრთხილება `stale_data`
 * (რომელი კატეგორია, რა თარიღით). `now` არ არის → უცვლელი (სუფთა ფუნქცია). ცვლის ასლს.
 * @param {any} md @param {number|null|undefined} now
 */
export function applyStaleness(md, now) {
  if (!md || typeof now !== 'number' || !Number.isFinite(now)) return md;
  /** @type {string[]} */
  const staleBlocks = [];
  for (const k of BLOCKS) {
    const b = md[k];
    if (hasValue(b) && b.provenance && isStale(b.provenance, now).stale) staleBlocks.push(k);
  }
  if (!staleBlocks.length) return md;
  const out = structuredClone(md);
  for (const k of staleBlocks) out[k].status = 'stale';
  // ზედა სტატუსი: ყველა მნიშვნელობიანი ბლოკი მოძველებულია → "stale"; ნაწილი → "partial" (შერეული სიახლე), ხელით შეყვანილი რჩება.
  const valued = BLOCKS.filter((k) => hasValue(out[k]));
  out.status = valued.every((k) => out[k].status === 'stale') ? 'stale' : out.status === 'manual' ? 'manual' : 'partial';
  const parts = staleBlocks.map((k) => `${BLOCK_LABELS_KA[/** @type {keyof typeof BLOCK_LABELS_KA} */ (k)]} — ${kaDate(out[k].provenance.retrievedAt)}`);
  out.warnings = (out.warnings || []).filter((/** @type {any} */ w) => w.code !== 'stale_data');
  out.warnings.push({ code: 'stale_data', message_ka: `მოძველებული მონაცემი (არა მიმდინარე): ${parts.join('; ')}`.slice(0, 300) });
  return out;
}

/**
 * დედაქალაქის ნიშანი MarketData-ში. @param {any} md
 * @returns {{ kind: 'capital', fromLocationId: string, fromCity: string, blocks: string[] } | null}
 */
export function capitalFallbackOf(md) {
  if (!md) return null;
  if (md.fallback && md.fallback.kind === 'capital') return md.fallback;
  const from = md.resolvedLocation?.fallbackFrom;
  if (!from) return null;
  const whole = md.resolvedLocation.matchStatus === 'capital-fallback';
  const blocks = BLOCKS.filter((k) => hasValue(md[k]) && (whole || md[k].fallback === true));
  return blocks.length ? { kind: 'capital', fromLocationId: from.locationId, fromCity: from.city_ka, blocks } : null;
}

/**
 * წყაროს სტრიქონი UI-სთვის: ბლოკები დაჯგუფებული წყაროსა და თარიღის მიხედვით.
 * ერთი ჯგუფი → [{ blocks: [...], label, date }] ერთი ელემენტით; UI მაშინ ძველებურად აჩვენებს „· თარიღი“.
 * @param {any} md @returns {{ blocks: string[], blocksKa: string, id: string, label: string, date: string|null, referencePeriod: string|null, stale: boolean, capital: boolean }[]}
 */
export function provenanceGroups(md) {
  if (!md) return [];
  /** @type {Map<string, any>} */
  const groups = new Map();
  for (const k of BLOCKS) {
    const b = md[k];
    if (!hasValue(b) || !b.provenance) continue;
    const p = b.provenance;
    const key = `${p.id}|${p.retrievedAt}|${b.fallback === true}`;
    if (!groups.has(key)) groups.set(key, { blocks: [], id: p.id, label: /** @type {any} */ (PROVENANCE_LABELS_KA)[p.id] || p.id, date: kaDate(p.retrievedAt), referencePeriod: p.referencePeriod ?? null, stale: false, capital: b.fallback === true });
    const g = groups.get(key);
    g.blocks.push(k);
    if (b.status === 'stale') g.stale = true;
  }
  return [...groups.values()].map((g) => ({ ...g, blocksKa: g.blocks.map((/** @type {string} */ k) => /** @type {any} */ (BLOCK_LABELS_KA)[k]).join(', ') }));
}
