// ცხოვრების ღირებულების მოკლე ბლოკი (MarketData v2 + §9). საორიენტაციოა; ოფიციალურ S-ს არ ცვლის.
import { h, icon } from './dom.js';
import * as P from '../providers/index.js';
import { formatAmount } from '../core/index.js';
import { R, sub, add, toFixed2 } from '../core/rational.js';

export const GROCERIES_LABEL = 'სურსათი — 15 ძირითადი პროდუქტის ერთეულის ფასი ჯამში (1 ლ რძე, 1 კგ ბრინჯი, 12 კვერცხი…), არა თვიური ან კვირის ხარჯი';
export const WITH_DATA = new Set(['fresh', 'cached', 'stale', 'partial']);
export const suggestBedrooms = (n) => (typeof P.suggestBedrooms === 'function' ? P.suggestBedrooms(n) : (n >= 2 ? 3 : 1));
const money = (x, cur) => (x == null ? '—' : `${formatAmount(x)} ${cur ?? ''}`.trim());
const avg = (p) => (p && typeof p === 'object' ? p.average ?? null : p ?? null);
const hasData = (md) => !!md && WITH_DATA.has(md.status);
const kaDate = (s) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s ?? '')); return m ? `${m[3]}.${m[2]}.${m[1]}` : (s ? String(s) : ''); };
const warn = (md, code) => (md?.warnings || []).find((w) => w.code === code) || null;

/** რეკომენდებული ქირა საძინებლების მიხედვით (ოფიციალური ↔ Numbeo, market-db.js); ძველ პასუხში — Numbeo-ს ცენტრი. */
export const rentFor = (md, beds) => (hasData(md) ? avg(md.rent?.recommended?.[`rent_${beds}br`]) ?? avg(md.rent?.items?.[`centre_${beds}br`]) : null);
/** ქირის მეტრიკის დეტალი (სანდოობა/წყაროები) ან null. */
export const rentDetail = (md, beds) => md?.metricDetails?.[`rent_${beds}br`] ?? md?.metricDetails?.[`rent_centre_${beds}br`] ?? null;
export const CONF_KA = { high: 'მაღალი', medium: 'საშუალო', low: 'დაბალი', insufficient: 'არასაკმარისი' };
export const INSUFFICIENT_KA = 'შეფასება არ არის საკმარისად სანდო';
/** ოჯახის შემადგენლობა: რიცხვი (ძველი API: თანმხლები წევრები) ან { adults, children }. */
function hhOf(x) {
  if (x && typeof x === 'object') return { adults: Math.max(1, x.adults ?? 1), children: Math.max(0, x.children ?? 0) };
  const n = Number(x) || 0;
  return { adults: n >= 1 ? 2 : 1, children: Math.max(0, n - 1) };
}
/** ოჯახის შემადგენლობა ფორმის/სცენარის წევრებიდან (მოსამსახურე + მეუღლე + 18+ = ზრდასრული; < 18 = ბავშვი). */
export function householdFromMembers(members) {
  return P.householdOf((members || []).map((f) => {
    const raw = f.age ?? f.ageRaw; const n = typeof raw === 'number' ? raw : /^\s*\d{1,3}\s*$/.test(String(raw ?? '')) ? Number(raw) : null;
    return { role: f.role, age: n };
  }));
}
const hhText = ({ adults, children }) => `${adults} ზრდასრული${children ? ` + ${children} ბავშვი` : ''}`;

/**
 * საორიენტაციო საცხოვრებელი ხარჯი ქირის გარეშე (§9 პ.2): ბიუჯეტი (1 პირი / ოჯახი 4) ან კომუნალური + ინტერნეტი.
 * @returns {{ deduction: any|null, label: string|null, note: string|null }}
 */
/** წყაროს მოკლე სახელი მომხმარებლისთვის (ტექნიკური id-ის ნაცვლად) */
const SOURCE_SHORT_KA = {
  'eurostat-prc_colc_ext': 'Eurostat-ის ოფიციალური კოეფიციენტი',
  'eurostat-prc_colc_tot': 'Eurostat-ის ოფიციალური კოეფიციენტი',
  'eurostat-prc_colc_rents': 'Eurostat-ის ქირის კვლევა',
};

export function livingDeduction(md, familyCount) {
  if (!hasData(md)) return { deduction: null, label: null, note: null };
  // ახალი ბაზა (metricDetails): ერთი ზრდასრულის რეკომენდებული ხარჯი × ოჯახის მასშტაბი (methodology.householdScale).
  // არასაკმარისი/შეუთავსებელი → არ აკლდება (და არც კომუნალური) — ალტერნატივები ჩანს.
  if (md.metricDetails?.budget_ex_rent_1a) {
    const hh = hhOf(familyCount);
    const hb = P.householdBudget(md, hh);
    const d = hb.detail;
    if (hb.insufficient || hb.value == null) {
      const alts = (d.alternatives || d.sourceValues || []).filter((x) => x.value).map((x) => `${x.sourceId === 'numbeo' ? 'Numbeo × ' + P.NUMBEO_LIVING_CALIBRATION : SOURCE_SHORT_KA[x.sourceId] ?? x.sourceId}: ${formatAmount(x.sourceId === 'numbeo' && !d.alternatives ? String((Math.round(Number(x.value) * Number(P.NUMBEO_LIVING_CALIBRATION) * 100) / 100).toFixed(2)) : x.value)}`);
      return { deduction: null, kind: 'insufficient', insufficient: true, confidence: d.confidence, alternatives: alts, household: hh,
        label: `საცხოვრებელი ხარჯი — ${INSUFFICIENT_KA}`, note: `${INSUFFICIENT_KA}${alts.length ? ` (${alts.join('; ')})` : ''} — არ გამოკლებულა` };
    }
    const src = md.budget?.basis === 'official' ? 'Eurostat' : `Numbeo × ${P.NUMBEO_LIVING_CALIBRATION}`;
    const est = hb.estimated;
    return { deduction: R(hb.value), estimated: est, kind: 'budget', confidence: hb.confidence, household: hh, factor: hb.factor,
      label: `საორიენტაციო საცხოვრებელი ხარჯი — ${hhText(hh)} (${src}; ქირის, სწავლისა და დაზღვევის გარეშე, კომუნალურის ჩათვლით) · სანდოობა: ${CONF_KA[hb.confidence] ?? '—'}${est ? ' · ≈ შეფასებული' : ''}`,
      note: `გამოკლებულია საცხოვრებელი ხარჯი — ${hhText(hh)} (${src}, მასშტაბი ${hb.factor}; სანდოობა: ${CONF_KA[hb.confidence] ?? '—'})` };
  }
  const b = md.budget; const alone = (typeof familyCount === 'object' ? (familyCount.adults + familyCount.children - 1) : familyCount) === 0;
  const budget = b ? avg(alone ? b.single : b.family4) : null;
  if (budget != null) {
    const est = b.estimated === true || b.basis === 'estimated-from-index' || (md.warnings || []).some((w) => w.code === 'budget_estimated');
    const who = alone ? 'ერთი პირის' : 'ოთხსულიანი ოჯახის';
    return { deduction: R(budget), estimated: est, kind: 'budget',
      label: `საორიენტაციო საცხოვრებელი ხარჯი — ${who} (Numbeo, ქირის და სწავლის გარეშე: კომუნალური, კვება, ტრანსპორტი)${est ? ' · ≈ ინდექსით შეფასებული' : ''}`,
      note: `გამოკლებულია ${who} თვიური ხარჯი ქირის გარეშე (Numbeo${est ? ', ≈ ინდექსით შეფასებული' : ''})` };
  }
  // ბიუჯეტი უკვე შეიცავს კომუნალურს — ამიტომ კომუნალური მხოლოდ ბიუჯეტის არქონისას აკლდება (არასოდეს ორივე).
  // აკლია → null, არასოდეს 0: თუ ერთ-ერთი აკლია, აკლდება მხოლოდ არსებული და წარწერა ამას ამბობს (incomplete).
  const u = avg(md.utilities?.basic85m2); const i = avg(md.utilities?.internet);
  if (u == null && i == null) return { deduction: null, label: null, note: null };
  if (u != null && i != null) return { deduction: add(R(u), R(i)), kind: 'utilities', label: 'კომუნალური (85 მ²) + ინტერნეტი (Numbeo)', note: 'გამოკლებულია კომუნალური (85 მ²) და ინტერნეტი' };
  const has = u != null ? 'კომუნალური (85 მ²)' : 'ინტერნეტი'; const miss = u != null ? 'ინტერნეტის' : 'კომუნალურის';
  return { deduction: R(u ?? i), kind: 'utilities', incomplete: true,
    label: `${has} (Numbeo) — ${miss} მონაცემი არ არის, არ გამოკლებულა`, note: `გამოკლებულია მხოლოდ ${has} (${miss} მონაცემი არ არის)` };
}

/**
 * რანჟირების/ცხრილის ნიშნები: დედაქალაქის მონაცემი ან დაბალი სანდოობა ქირაში ან გამოკლებულ საცხოვრებელ ხარჯში.
 * ასეთი სტრიქონი ცალკე ჯგუფშია (ზუსტი ქალაქის მონაცემის შემდეგ) და ხილული გაფრთხილება აქვს.
 * @returns {{ capital: string|null, low: boolean, reasons: string[], text: string|null }}
 */
export function rankingFlags(md, beds, livingKind = null) {
  const none = { capital: null, low: false, insufficient: false, reasons: [], text: null };
  if (!hasData(md)) return none;
  const used = ['rent', livingKind === 'budget' ? 'budget' : livingKind === 'utilities' ? 'utilities' : null].filter(Boolean);
  const fb = P.capitalFallbackOf ? P.capitalFallbackOf(md) : null;
  const det = md.metricDetails || {};
  const rd = det[`rent_${beds}br`] ?? null;
  const bd = livingKind === 'budget' || livingKind === 'insufficient' ? det.budget_ex_rent_1a ?? null : null;
  // დედაქალაქი: ქირის ან გამოკლებული ხარჯის მეტრიკა/ბლოკი დედაქალაქიდანაა (ახალ ბაზაში — metricDetails.fallback)
  const blockCap = (/** @type {string} */ b) => !!fb && fb.blocks.includes(b);
  const rentCap = rd ? !!rd.fallback : blockCap('rent');
  const livCap = bd ? !!bd.fallback : livingKind === 'budget' ? blockCap('budget') : livingKind === 'utilities' ? blockCap('utilities') : false;
  const capital = rentCap || livCap ? fb?.fromCity ?? md.resolvedLocation?.fallbackFrom?.city_ka ?? '—' : null;
  const reasons = [];
  for (const b of used) if (md[b]?.status === 'stale') reasons.push(`${b}:stale`);
  const metrics = [rd ? `rent_${beds}br` : `rent_centre_${beds}br`, ...(bd ? ['budget_ex_rent_1a'] : livingKind === 'utilities' ? ['utilities_85m2', 'internet'] : [])];
  for (const m of metrics) if (['low', 'insufficient'].includes(det[m]?.confidence)) reasons.push(`${m}:${det[m].confidence}`);
  if (livingKind === 'insufficient') reasons.push('budget_ex_rent_1a:insufficient');
  const insufficient = reasons.some((r) => r.endsWith(':insufficient'));
  const low = reasons.length > 0;
  const text = capital ? `${P.CAPITAL_SCENARIO_LABEL_KA} (${capital})` : insufficient ? `${INSUFFICIENT_KA} — ${[...new Set(reasons.filter((r) => r.endsWith('insufficient')).map((r) => (r.startsWith('rent') ? 'ქირა' : 'საცხოვრებელი ხარჯი')))].join(', ')}`
    : low ? `დაბალი სანდოობა — ${[...new Set(reasons.map((r) => (r.startsWith('rent') ? 'ქირა' : 'საცხოვრებელი ხარჯი')))].join(', ')}` : null;
  return { capital, low, insufficient, reasons, text };
}

/**
 * წყაროს თარიღები ბლოკების მიხედვით: ერთი წყარო/თარიღი → „· 01.12.2026“ (როგორც ადრე); სხვადასხვა → ძირითადი თარიღი
 * + დანარჩენი ცალკე, მაგ. „· 01.12.2026 · თვიური ხარჯი: Numbeo, შენახული ასლი, 31.10.2026“.
 */
export function sourceDatesText(md) {
  const groups = P.provenanceGroups ? P.provenanceGroups(md) : [];
  if (groups.length <= 1) {
    const g = groups[0];
    const d = g?.date || (md?.fetchedAt ? kaDate(md.fetchedAt) : '');
    return d ? ` · ${d}${g?.stale ? ' (მოძველებული)' : ''}` : '';
  }
  const sorted = groups.slice().sort((a, b) => b.blocks.length - a.blocks.length);
  const [main, ...rest] = sorted;
  return [` · ${main.date}${main.stale ? ' (მოძველებული)' : ''}`,
    ...rest.map((g) => ` · ${g.blocksKa}: ${g.label}${g.capital ? ' (დედაქალაქი)' : ''}, ${g.date}${g.stale ? ' (მოძველებული)' : ''}`)].join('');
}

/**
 * საორიენტაციო ნაშთი საცხოვრებელი ხარჯების შემდეგ. remainder — ათწილადი სტრიქონი ან რაციონალი.
 * @returns {{ value: string|null, note: string|null, deduction: string|null, label: string|null }}
 */
export function livingRemainder(remainder, md, familyCount) {
  const d = livingDeduction(md, familyCount);
  const extra = { confidence: d.confidence ?? null, insufficient: !!d.insufficient, alternatives: d.alternatives ?? [], household: d.household ?? null };
  if (remainder == null || !d.deduction) return { value: null, note: d.note, deduction: d.deduction ? toFixed2(d.deduction) : null, label: d.label, estimated: !!d.estimated, kind: d.kind ?? null, ...extra };
  return { value: toFixed2(sub(R(remainder), d.deduction)), note: d.note, deduction: toFixed2(d.deduction), label: d.label, estimated: !!d.estimated, kind: d.kind, ...extra };
}

/** ბლოკის სტრიქონები — ეკრანისა და PDF-ის საერთო წყარო. */
export function marketRows(md, beds, { compact = false, familyCount = 0 } = {}) {
  if (!hasData(md)) return null;
  const cur = md.currency;
  const u = md.utilities || {}; const g = md.groceries || {}; const r = md.restaurants || {}; const b = md.budget || null;
  const c = avg(md.rent?.items?.[`centre_${beds}br`]); const o = avg(md.rent?.items?.[`outside_${beds}br`]);
  const rows = [];
  const rd = rentDetail(md, beds); const rec = rentFor(md, beds);
  const conf = (d) => (d ? ` (სანდოობა: ${CONF_KA[d.confidence] ?? '—'})` : '');
  if (rd && md.rent?.recommended) rows.push(compact
    ? { label: `ქირა, ${beds} საძ.`, value: `${money(rec, cur)}${conf(rd)}`, raw: rec }
    : { label: `ქირა, ${beds} საძინებელი (რეკომენდებული)`, value: `${money(rec, cur)}${conf(rd)}${c != null ? ` · Numbeo ცენტრი ${money(c, cur)}` : ''}`, raw: rec, testid: 'market-rent' });
  else rows.push(compact
    ? { label: `ქირა, ${beds} საძ. (ცენტრი)`, value: money(c, cur), raw: c }
    : { label: `ქირა, ${beds} საძინებელი`, value: `ცენტრი ${money(c, cur)} · გარეუბანი ${money(o, cur)}`, raw: c, testid: 'market-rent' });
  rows.push({ label: compact ? 'კომუნალური + ინტ.' : 'კომუნალური (85 მ²) + ინტერნეტი', value: avg(u.basic85m2) != null || avg(u.internet) != null ? `${money(avg(u.basic85m2), cur)} + ${money(avg(u.internet), cur)}` : '—', raw: avg(u.basic85m2) });
  rows.push({ label: GROCERIES_LABEL, value: money(g.basketItemsSum, cur), raw: g.basketItemsSum, long: true });
  rows.push({ label: compact ? 'რესტორანი' : 'რესტორანი (ბიუჯეტური / საშუალო 2 პირზე)', value: avg(r.inexpensiveMeal) != null || avg(r.midRangeForTwo) != null ? `${money(avg(r.inexpensiveMeal), cur)} / ${money(avg(r.midRangeForTwo), cur)}` : '—', raw: avg(r.inexpensiveMeal) });
  if (md.metricDetails?.budget_ex_rent_1a) {
    const liv = livingDeduction(md, familyCount); const hh = hhOf(familyCount);
    rows.push({ label: `თვიური ხარჯი ქირის გარეშე (${hhText(hh)})`, value: liv.insufficient ? INSUFFICIENT_KA : `${money(toFixed2(liv.deduction), cur)}${liv.estimated ? ' ≈' : ''} (სანდოობა: ${CONF_KA[liv.confidence] ?? '—'})`,
      raw: liv.deduction ? toFixed2(liv.deduction) : null, testid: compact ? null : 'market-budget' });
  } else if (b && (avg(b.single) != null || avg(b.family4) != null)) {
    const est = b.estimated || b.basis === 'estimated-from-index';
    rows.push({ label: (compact ? 'თვიური ხარჯი (1 / 4 პირი)' : 'თვიური ხარჯი ქირის გარეშე (1 პირი / ოჯახი 4)') + (est ? ' ≈ ინდექსით' : ''), value: `${money(avg(b.single), cur)} / ${money(avg(b.family4), cur)}`, raw: avg(hhOf(familyCount).adults + hhOf(familyCount).children === 1 ? b.single : b.family4), testid: compact ? null : 'market-budget' });
  }
  return rows;
}

/** მცირე შენიშვნები: ასლი, დედაქალაქი, კურსი. */
export function marketNotes(md) {
  if (!md) return [];
  const out = [];
  const snap = warn(md, 'snapshot_copy');
  if (snap) out.push({ kind: 'badge', text: snap.message_ka || `შენახული მონაცემი · ${kaDate(md.fetchedAt ?? md.budget?.sourceUpdatedAt)}` });
  const cap = warn(md, 'capital_fallback');
  const fb = P.capitalFallbackOf ? P.capitalFallbackOf(md) : null;
  if (fb) {
    // დედაქალაქის მონაცემი არასოდეს ჩანს ქალაქის საკუთარ ფასად
    const whole = md.resolvedLocation?.matchStatus === 'capital-fallback';
    const which = whole ? '' : `: ${fb.blocks.map((b) => P.BLOCK_LABELS_KA?.[b] ?? b).join(', ')}`;
    out.push({ kind: 'line', testid: 'market-capital-fallback', text: `${P.CAPITAL_SCENARIO_LABEL_KA} (${fb.fromCity})${which}` });
  } else if (cap || md.resolvedLocation?.matchStatus === 'capital-fallback') {
    out.push({ kind: 'line', text: cap?.message_ka || `ქალაქის მონაცემი არ მოიძებნა — ნაჩვენებია დედაქალაქის (${md.resolvedLocation?.city ?? '—'}) მონაცემი` });
  }
  const st = warn(md, 'stale_data');
  if (st) out.push({ kind: 'line', testid: 'market-stale', text: st.message_ka || 'მოძველებული მონაცემი — არ არის მიმდინარე ფასი' });
  const lc = warn(md, 'low_confidence');
  if (lc) out.push({ kind: 'tiny', text: lc.message_ka || 'დაბალი სანდოობა — საორიენტაციოდ' });
  const be = warn(md, 'budget_estimated');
  if (be) out.push({ kind: 'tiny', text: be.message_ka || '≈ შეფასებულია Numbeo-ს ინდექსით' });
  const fx = warn(md, 'reference_fx');
  if (fx) out.push({ kind: 'tiny', text: fx.message_ka || '≈ გადაყვანილია USD-დან Numbeo-ს კურსით (საორიენტაციოდ)' });
  return out;
}

function row(x) {
  return h('div', { class: 'mrow' + (x.long ? ' long' : '') }, h('span', { class: 'mrow-l' }, x.label), h('span', { class: 'mrow-v', 'data-value': x.raw ?? '', 'data-testid': x.testid ?? null }, x.value));
}

export function skeleton(rows = 4) {
  return h('div', { class: 'mlist', 'aria-hidden': 'true' }, Array.from({ length: rows }, () => h('div', { class: 'mrow' }, h('span', { class: 'sk' }), h('span', { class: 'sk sk-s' }))));
}

/** md = null + loading → ჩონჩხი; მონაცემის გარეშე → ერთი ნაცრისფერი ხაზი. */
export function marketList(md, beds, { loading = false, source = true, compact = false, familyCount = 0 } = {}) {
  if (loading) return h('div', { class: 'market-load', 'aria-busy': 'true' }, h('span', { class: 'sr-only' }, 'ფასები იტვირთება'), skeleton());
  if (md?.status === 'pending_refresh') return h('p', { class: 'muted small', 'data-testid': 'market-unavailable' }, 'ფასები მალე განახლდება');
  const rows = marketRows(md, beds, { compact, familyCount });
  if (!rows) return h('p', { class: 'muted small', 'data-testid': 'market-unavailable' }, 'ფასები ამჟამად მიუწვდომელია');
  const notes = marketNotes(md);
  return h('div', { class: 'mlist' },
    notes.filter((n) => n.kind === 'badge').map((n) => h('span', { class: 'mbadge' }, n.text)),
    notes.filter((n) => n.kind === 'line').map((n) => h('p', { class: 'muted small mnote', 'data-testid': n.testid ?? null }, n.text)),
    rows.map(row),
    md.indices?.costOfLiving != null ? h('p', { class: 'mindex' }, compact ? `ინდექსი: ${md.indices.costOfLiving} (ნიუ-იორკი = 100)` : `ცხოვრების ღირებულების ინდექსი: ${md.indices.costOfLiving} (ნიუ-იორკი = 100)`) : null,
    source ? notes.filter((n) => n.kind === 'tiny').map((n) => h('p', { class: 'msource' }, n.text)) : null,
    source && md.provider ? h('p', { class: 'msource', 'data-testid': 'market-source' },
      md.provider.sourceUrl ? h('a', { href: md.provider.sourceUrl, rel: 'noopener noreferrer', target: '_blank' }, md.provider.attribution_ka || 'წყარო: Numbeo.com') : (md.provider.attribution_ka || ''),
      sourceDatesText(md)) : null);
}

/* ---------- ფილები (ეკრანი): ხატულა + დიდი ციფრი + მოკლე წარწერა ---------- */
// ხატულები ხელით დახატულია (24×24, stroke) — გარე ბიბლიოთეკის გარეშე.
const ICONS = {
  rent: ['M3 10.5 12 3l9 7.5', 'M5 9.5V21h14V9.5', 'M10 21v-6h4v6'],
  bolt: ['M13 2 4 14h7l-1 8 9-12h-7z'],
  wifi: ['M2 8.8a15 15 0 0 1 20 0', 'M5 12.3a10 10 0 0 1 14 0', 'M8.5 15.8a5 5 0 0 1 7 0', 'M12 19.5h.01'],
  cart: ['M3 3h2l2.4 11.2a2 2 0 0 0 2 1.6h8.2a2 2 0 0 0 1.9-1.4L21 8H6.2', 'M9.5 20.5h.01', 'M17.5 20.5h.01'],
  food: ['M4 2v7a3 3 0 0 0 3 3v10', 'M10 2v7a3 3 0 0 1-3 3', 'M7 2v6', 'M19 22V2c-2.5 1-4 3.5-4 7v4h4'],
  wallet: ['M20 7H5a2 2 0 0 1 0-4h13v4', 'M3 5v14a2 2 0 0 0 2 2h15v-4', 'M20 11h-4a2 2 0 0 0 0 4h4z'],
  chart: ['M3 3v18h18', 'M7 15l4-4 3 3 6-7'],
};
function tile(key, label, value, sub, o = {}) {
  return h('li', { class: 'irow', 'data-tile': key, title: o.title ?? null },
    icon(ICONS[o.icon ?? key]),
    h('span', { class: 'irow-t' }, h('span', { class: 'irow-l' }, label, o.conf ? confBadge(o.conf) : null), sub ? h('span', { class: 'irow-s' }, sub) : null,
      o.hidden ? h('span', { class: 'sr-only' }, o.hidden) : null),
    h('span', { class: 'irow-v', 'data-value': o.raw ?? '', 'data-testid': o.testid ?? null }, value));
}

/** სანდოობის მცირე ნიშანი (მაღალი/საშუალო/დაბალი/არასაკმარისი). */
export function confBadge(conf) {
  return h('span', { class: `cbadge c-${conf}`, 'data-conf': conf, 'data-testid': 'confidence-badge', title: 'სანდოობა' }, CONF_KA[conf] ?? conf);
}
const SRC_KA = { numbeo: 'Numbeo.com', 'eurostat-prc_colc_rents': 'Eurostat — ქირის კვლევა', 'eurostat-hicp': 'Eurostat — HICP', 'eurostat-prc_colc_tot': 'Eurostat — კორექციის კოეფიციენტი',
  'eurostat-prc_colc_ext': 'Eurostat — კორექციის კოეფიციენტი (EU-ს გარეთ)', 'eurostat-hbs': 'Eurostat — HBS 2020', 'eurostat-ppp': 'Eurostat — PPP', 'ecb-exr': 'ECB — გაცვლითი კურსი' };
const ROLE_KA = { primary: 'ძირითადი', 'cross-check': 'შედარება', 'index-base': 'ინდექსი (საწყისი)', 'index-latest': 'ინდექსი (ბოლო)', fx: 'კურსი', input: 'შემავალი', 'previous-year': 'წინა წელი' };
const RANGE_KA = { 'published-min-max': 'წყაროს მინ.–მაქს. (არა ნდობის ინტერვალი)', interquartile: 'კვარტილთაშორისი', 'computed-ci95': '95% ინტერვალი' };
/**
 * „წყარო და სანდოობა“ — ქირისა და საცხოვრებელი ხარჯის მეტრიკების წყაროები (მნიშვნელობა, პერიოდი, მიღების თარიღი, ბმული),
 * დიაპაზონი თავისი ტიპით და წყაროებს შორის სხვაობა. ძველ პასუხში (metricDetails-ის გარეშე) — არაფერი.
 */
export function sourceDisclosure(md, beds) {
  const det = md?.metricDetails; if (!det) return null;
  const items = [[`rent_${beds}br`, `ქირა, ${beds} საძინებელი`], ['budget_ex_rent_1a', 'საცხოვრებელი ხარჯი, 1 ზრდასრული']].filter(([k]) => det[k]);
  if (!items.length) return null;
  const cur = md.currency;
  return h('details', { class: 'msrc', 'data-testid': 'market-sources' }, h('summary', null, 'წყარო და სანდოობა'),
    items.map(([k, label]) => { const d = det[k]; return h('div', { class: 'msrc-m', 'data-metric': k },
      h('p', { class: 'msrc-h' }, h('strong', null, label), ' — ', d.recommendedValue != null && d.confidence !== 'insufficient' ? money(d.recommendedValue, d.currency ?? cur) : INSUFFICIENT_KA, ' ', confBadge(d.confidence)),
      d.confidenceReason ? h('p', { class: 'tiny muted' }, d.confidenceReason) : null,
      d.range && (d.range.low || d.range.high) ? h('p', { class: 'tiny' }, `დიაპაზონი: ${money(d.range.low, cur)} – ${money(d.range.high, cur)} (${RANGE_KA[d.range.type] ?? 'ტიპი უცნობია'})`) : null,
      d.sourceDisagreementPercent != null ? h('p', { class: 'tiny' }, `წყაროებს შორის სხვაობა: ${d.sourceDisagreementPercent}%`) : null,
      h('ul', { class: 'msrc-l' }, (d.sourceValues || []).filter((x) => x.value != null).slice(0, 8).map((x) => h('li', null,
        x.url ? h('a', { href: x.url, rel: 'noopener noreferrer', target: '_blank' }, SRC_KA[x.sourceId] ?? x.sourceId) : (SRC_KA[x.sourceId] ?? x.sourceId),
        `: ${x.currency ? money(x.value, x.currency) : x.value}${x.role ? ` (${ROLE_KA[x.role] ?? x.role})` : ''}${x.referencePeriod ? ` · პერიოდი ${x.referencePeriod}` : ''}${x.retrievedAt ? ` · მიღებულია ${kaDate(x.retrievedAt)}` : ''}`))),
      (d.warnings || []).length ? h('p', { class: 'tiny muted' }, d.warnings.join(' · ')) : null); }));
}

/** ცხოვრების ღირებულების ფილები. compact — შედარების ბარათისთვის. */
export function marketTiles(md, beds, { loading = false, compact = false, familyCount = 0, source = true } = {}) {
  if (loading) return h('div', { class: 'market-load', 'aria-busy': 'true' }, h('span', { class: 'sr-only' }, 'ფასები იტვირთება'), skeleton(3));
  if (md?.status === 'pending_refresh') return h('p', { class: 'muted small', 'data-testid': 'market-unavailable' }, 'ფასები მალე განახლდება');
  if (!hasData(md)) return h('p', { class: 'muted small', 'data-testid': 'market-unavailable' }, 'ფასები ამჟამად მიუწვდომელია');
  const cur = md.currency;
  const m = (x) => (x == null ? '—' : `${formatAmount(x)} ${cur}`);
  const u = md.utilities || {}; const g = md.groceries || {}; const r = md.restaurants || {}; const b = md.budget || null;
  const c = avg(md.rent?.items?.[`centre_${beds}br`]); const o = avg(md.rent?.items?.[`outside_${beds}br`]);
  const rec = rentFor(md, beds); const rd = rentDetail(md, beds);
  const hh = hhOf(familyCount); const alone = hh.adults === 1 && hh.children === 0;
  const liv = md.metricDetails?.budget_ex_rent_1a ? livingDeduction(md, hh) : null;
  const bud = liv ? (liv.deduction ? toFixed2(liv.deduction) : null) : b ? avg(alone ? b.single : b.family4) : null;
  const est = liv ? !!liv.estimated : !!b && (b.estimated === true || b.basis === 'estimated-from-index');
  const notes = marketNotes(md);
  // დედაქალაქიდან აღებული კატეგორია ფილაზეც ჩანს (არასოდეს — როგორც ქალაქის საკუთარი ფასი)
  const capTag = (b) => (md[b]?.fallback === true || md.resolvedLocation?.matchStatus === 'capital-fallback' ? ' · დედაქალაქი' : '');
  const tiles = [
    rd && md.rent?.recommended
      ? tile('rent', 'ქირა', m(rec), `${beds} საძ. · ${rd.sourceValues?.[0]?.sourceId === 'numbeo' ? 'Numbeo, ცენტრი' : 'Eurostat'}${c != null && rd.sourceValues?.[0]?.sourceId !== 'numbeo' && !compact ? ` · Numbeo ცენტრი ${formatAmount(c)}` : ''}${rd.fallback ? ' · დედაქალაქი' : ''}`, { raw: rec, testid: compact ? null : 'market-rent', conf: rd.confidence })
      : tile('rent', 'ქირა', m(c), `ცენტრი · ${beds} საძ.${o != null && !compact ? ` · გარეუბანი ${formatAmount(o)}` : ''}${capTag('rent')}`, { raw: c, testid: compact ? null : 'market-rent' }),
    tile('utilities', 'კომუნალური', m(avg(u.basic85m2)), `85 მ² ბინა, თვეში${capTag('utilities')}`, { icon: 'bolt', raw: avg(u.basic85m2) }),
    tile('internet', 'ინტერნეტი', m(avg(u.internet)), 'თვეში', { icon: 'wifi', raw: avg(u.internet) }),
    tile('groceries', 'სურსათი', m(g.basketItemsSum), '15 პროდუქტის ერთ. ფასი · არა თვიური', { icon: 'cart', raw: g.basketItemsSum, title: GROCERIES_LABEL, hidden: GROCERIES_LABEL }),
    tile('restaurants', 'რესტორანი', m(avg(r.inexpensiveMeal)), `ბიუჯეტური · 2 პირზე ${avg(r.midRangeForTwo) != null ? formatAmount(avg(r.midRangeForTwo)) : '—'}`, { icon: 'food', raw: avg(r.inexpensiveMeal) }),
    liv
      ? tile('budget', 'თვიური ხარჯი', liv.insufficient ? 'არასაკმარისი' : m(bud), liv.insufficient ? INSUFFICIENT_KA : `${hhText(hh)} · ქირის გარეშე${est ? ' · ≈ შეფასებული' : ''}${md.metricDetails.budget_ex_rent_1a.fallback ? ' · დედაქალაქი' : ''}`,
        { icon: 'wallet', raw: bud, testid: compact ? null : 'market-budget', conf: liv.confidence ?? md.metricDetails.budget_ex_rent_1a.confidence })
      : tile('budget', 'თვიური ხარჯი', m(bud), `${alone ? '1 პირი' : 'ოჯახი (4)'} · ქირის გარეშე${est ? ' · ≈ ინდექსით' : ''}${capTag('budget')}`, { icon: 'wallet', raw: bud, testid: compact ? null : 'market-budget',
        hidden: b ? `1 პირი: ${m(avg(b.single))}; ოჯახი 4: ${m(avg(b.family4))}` : null }),
    tile('index', 'ინდექსი', md.indices?.costOfLiving != null ? String(md.indices.costOfLiving) : '—', `ცხოვრება${md.indices?.costOfLivingPlusRent != null ? ` · +ქირა ${md.indices.costOfLivingPlusRent}` : ''} · ნიუ-იორკი = 100`, { icon: 'chart', raw: md.indices?.costOfLiving ?? null }),
  ].filter(Boolean);
  const small = [...notes.map((n) => n.text), source && md.provider ? null : null].filter(Boolean);
  const fbNote = notes.some((n) => n.testid === 'market-capital-fallback');
  return h('div', { class: 'mtiles-wrap' },
    h('ul', { class: 'ilist' + (compact ? ' compact' : '') }, tiles),
    small.length ? h('p', { class: 'mnotes', 'data-testid': fbNote ? 'market-capital-fallback' : null }, small.join(' · ')) : null,
    compact ? null : sourceDisclosure(md, beds),
    source && md.provider ? h('p', { class: 'msource', 'data-testid': 'market-source' },
      md.provider.sourceUrl ? h('a', { href: md.provider.sourceUrl, rel: 'noopener noreferrer', target: '_blank' }, md.provider.attribution_ka || 'წყარო: Numbeo.com') : (md.provider.attribution_ka || ''),
      sourceDatesText(md)) : null);
}
