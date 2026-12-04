// საფეხური 4: მთავარი — დარჩენილი თანხა ქირისა და სწავლის შემდეგ; დანარჩენი — ბარათებად; დეტალები ერთი ღილაკით.
import { h, uid } from './dom.js';
import * as core from '../core/index.js';
import { marketTiles, marketRows, marketNotes, householdFromMembers } from './market.js';
import { computeChain, renderChain, rentBreakdownRows, chainRows, CHAIN_NOTE } from './chain.js';
import { R, sub, mul, toFixed2, fromExactString } from '../core/rational.js';

export const v = (c) => (c && typeof c === 'object' ? c.value ?? null : c ?? null);
export const fmt = (c, cur) => { const x = v(c); return x == null ? '—' : `${core.formatAmount(x)} ${cur ?? ''}`.trim(); };
export const ROLE_KA = { spouse: 'მეუღლე', child: 'შვილი', guardianship: 'მეურვეობის ქვეშ მყოფი' };

/** ეკრანისა და PDF-ის საერთო მოდელი (ერთი წყარო — ციფრები არ აცდება ერთმანეთს). */
export function resultModel({ r, rOld = null, st, sc, mission, data, personName, md = null, mdLoading = false, beds = 1 }) {
  const cur = r?.currency ?? mission?.fundingCurrency ?? '';
  const m = r?.monthly || {};
  const ed = r?.education || {};
  const noRent = sc.rent.amount == null;
  const hasEdu = (sc.education || []).length > 0;
  const undetermined = v(m.DminusT) == null;
  const why = undetermined ? (v(m.K) == null ? 'ამ დაწესებულებისთვის კოეფიციენტი (K) ნორმატიულ დანართებში არ არის — თანხა ვერ დადგინდება.' : (m.S?.reason_ka || 'თანხა ვერ დადგინდა.')) : null;
  const pos = core.positionProfiles(data).find((p) => p.id === 'annex2')?.entries.find((e) => e.id === st.entryId);
  const otr = r?.oneTimeReimbursements || {};
  const ot = [];
  if (st.ex.settlement) {
    const s = r?.oneTimeAllowances?.settlement;
    const iu = s?.inputsUsed || {};
    const rate = iu.dailyRate && typeof iu.dailyRate === 'object' ? iu.dailyRate.amount : iu.dailyRate;
    const rateCur = iu.dailyRateCurrency ?? (iu.dailyRate && typeof iu.dailyRate === 'object' ? iu.dailyRate.currency : null) ?? s?.currency;
    ot.push({ label: 'პირველადი მოწყობა', value: v(s) == null ? 'ნორმა ვერ მოიძებნა' : fmt(s, s.currency ?? cur), raw: v(s),
      sub: v(s) != null && rate != null ? `${core.formatAmount(rate)} ${rateCur} × 60 × (1 + 10% × ${iu.n ?? 0})` : null });
  }
  if (st.ex.baggage) {
    const b = otr.baggage; const claimed = (sc.baggage?.claims || []).length > 0;
    ot.push({ label: 'ბარგის გადაზიდვა', value: claimed ? fmt(b?.reimbursable, cur) : `მაქს. ${fmt(b?.cap, cur)}`, raw: claimed ? v(b?.reimbursable) : v(b?.cap),
      sub: claimed ? `ლიმიტი ${fmt(b?.cap, cur)}` : 'ანაზღაურდება ფაქტიური ხარჯი ლიმიტამდე' });
  }
  if (st.ex.broker) ot.push({ label: 'მაკლერის მომსახურება', value: sc.broker ? fmt(otr.broker, cur) : 'მიუთითეთ საკომისიო', raw: v(otr.broker),
    sub: sc.broker ? `${st.head ? '80%' : '50%'} საკომისიოსი, მაქს. ერთი თვის ქირა` : null });
  const ins = st.ex.insurance ? (r?.insurance?.perPerson || []).map((p) => ({ name: personName(p.personId), cap: v(p.annualCap), reimb: v(p.reimbursable), entered: p.policyCost != null && v(p.policyCost) != null })) : [];
  const sum = (xs) => { const ok = xs.filter((x) => x != null); return ok.length === xs.length && ok.length ? (ok.reduce((a, b) => a + Math.round(Number(b) * 100), 0) / 100).toFixed(2) : null; };
  const heroVal = noRent ? null : v(r?.remainder?.value);
  const household = householdFromMembers(st.family);
  const chain = computeChain(r, md, household, { hasEdu });
  const living = chain.living;
  return {
    cur, noRent, hasEdu, undetermined, why, m, ed, ot, ins, md, mdLoading, beds, familyCount: household, living, chain,
    chainRows: chainRows(chain), chainNote: CHAIN_NOTE, rentRows: rentBreakdownRows(chain), baseNote: baseNoteText(data),
    city: mission?.location_ka ?? '',
    editions: editionsModel(r, rOld, cur, noRent),
    marketRows: marketRows(md, beds, { familyCount: household }), marketNotes: marketNotes(md),
    insCapTotal: sum(ins.map((p) => p.cap).filter((x) => x != null).length ? ins.map((p) => p.cap).filter((x) => x != null) : [null]), insReimbTotal: ins.some((p) => p.entered) ? sum(ins.filter((p) => p.entered).map((p) => p.reimb)) : null,
    hero: heroVal,
    missing: (r?.missingInputs || [])[0]?.message_ka ?? null,
    S: noRent ? v(m.DminusT) : v(m.S),
    rows: [['H', 'საბაზისო თანხა', m.H, true], ['A', 'თანამდებობის პროცენტი', m.A, false, '%'], ['K', 'ქვეყნის კოეფიციენტი', m.K], ['C', 'ოჯახის წევრები (დანამატით)', m.C],
      ['D', 'პერსონალური თანხა', m.D, true], ['E', 'ბინის წილი', m.E, false, '%'], ['T', 'ბინის წილი თანხაში', m.T, true],
      ['G', 'ქირა', m.G, true], ['F', 'ქირის ანაზღაურება', m.F, true], ['S', 'ყოველთვიური თანხა (D − T + F)', m.S, true]]
      .map(([k, label, c, money, suf]) => ({ k, label, raw: v(c), text: v(c) == null ? '—' : money ? fmt(c, cur) : `${v(c)}${suf ?? ''}` })),
    inputs: [
      ['დაწესებულება', mission ? `${mission.location_ka} — ${mission.shortName}` : '—'],
      ['თანამდებობა', pos ? `${pos.positions_ka?.join(' / ') ?? pos.title_ka} (${pos.percent}%)` : '—'],
      ['ხელმძღვანელი', st.head ? 'დიახ' : 'არა'],
      ['ოჯახი', st.family.length ? st.family.map((f) => `${ROLE_KA[f.role]}${f.ageRaw ? ` (${f.ageRaw})` : ''}`).join(', ') : 'არა'],
      ['ქირა თვეში', sc.rent.amount != null ? fmt(sc.rent.amount, cur) + (st.rentFromMarket ? ' (Numbeo-ს საშუალო)' : '') : 'არ არის მითითებული'],
      ['სკოლა/ბაღი თვეში', hasEdu ? sc.education.map((e) => fmt(e.tuition, cur)).join(', ') : '—'],
    ],
  };
}

const exact = (c) => {
  if (c == null || typeof c !== 'object') return c == null ? null : R(c);
  if (c.exact) return /^-?\d+(\/\d+)?$/.test(c.exact) ? fromExactString(c.exact) : R(c.exact);
  return c.value != null ? R(c.value) : null;
};
const signedText = (x) => (x == null ? '' : /^-/.test(x) ? core.formatAmount(x) : /^0(\.0+)?$/.test(x) ? core.formatAmount(x) : `+${core.formatAmount(x)}`);
/**
 * ძველი (2026-12-31-მდე, №01-82) და ახალი (2027-01-01-დან, №01-407) წესის შედარება — ორივე core.calculate()-ით,
 * იგივე სცენარით. სხვაობა — ზუსტი მნიშვნელობებიდან.
 */
export function editionsModel(r, rOld, cur, noRent) {
  if (!r || !rOld) return null;
  const pick = (res) => {
    const m = res.monthly || {};
    const S = noRent ? m.DminusT : m.S;
    return { H: v(m.H), K: v(m.K), E: v(m.E), S: v(S), Sx: exact(S), rem: noRent ? null : v(res.remainder?.value), remx: noRent ? null : exact(res.remainder?.value) };
  };
  const o = pick(rOld), n = pick(r);
  const d = (a, b) => (a != null && b != null ? toFixed2(sub(b, a)) : null);
  const y = (x) => (x != null ? toFixed2(mul(x, R('12'))) : null);
  const m = (x) => (x == null ? '—' : `${core.formatAmount(x)} ${cur}`);
  const rows = [
    { key: 'H', label: 'საბაზისო თანხა (H)', old: o.H == null ? '—' : m(o.H), new: n.H == null ? '—' : m(n.H), oldRaw: o.H, newRaw: n.H, diff: null },
    { key: 'K', label: 'ქვეყნის კოეფიციენტი (K)', old: o.K ?? '—', new: n.K ?? '—', oldRaw: o.K, newRaw: n.K, diff: null },
    { key: 'E', label: 'ბინის წილი (E)', old: o.E == null ? '—' : `${o.E}%`, new: n.E == null ? '—' : `${n.E}%`, oldRaw: o.E, newRaw: n.E, diff: null },
    { key: 'S', label: noRent ? 'ყოველთვიური თანხა (ქირის გარეშე)' : 'ყოველთვიური სამივლინებო თანხა', old: m(o.S), new: m(n.S), oldRaw: o.S, newRaw: n.S, diff: d(o.Sx, n.Sx), strong: true },
  ];
  if (!noRent) rows.push({ key: 'rem', label: 'დარჩენილი ქირისა და სწავლის შემდეგ', old: m(o.rem), new: m(n.rem), oldRaw: o.rem, newRaw: n.rem, diff: d(o.remx, n.remx) });
  const oy = y(o.Sx), ny = y(n.Sx);
  rows.push({ key: 'Sy', label: 'სამივლინებო თანხა წელიწადში (× 12)', old: m(oy), new: m(ny), oldRaw: oy, newRaw: ny, diff: o.Sx != null && n.Sx != null ? toFixed2(mul(sub(n.Sx, o.Sx), R('12'))) : null });
  return {
    oldTitle: 'მოქმედი წესი', oldWhen: '2026 წლის 31 დეკემბრამდე', oldAct: 'ბრძანება №01-82 (ძველი დანართები №2–4)',
    newTitle: 'ახალი წესი', newWhen: '2027 წლის 1 იანვრიდან', newAct: 'ბრძანება №01-407 (ახალი დანართები №2–4)',
    rows, oldAvailable: o.S != null,
    note: 'ზემოთ ნაჩვენები თანხები დათვლილია ახალი წესით (2027 წლის 1 იანვრიდან). ქირა, ოჯახი და სწავლა ორივე სვეტში ერთნაირია.',
  };
}

function renderEditions(E) {
  if (!E) return null;
  const val = (t, raw, testid) => h('td', { class: 'num', 'data-value': raw ?? '', 'data-testid': testid ?? null }, t);
  return h('section', { class: 'editions', 'data-testid': 'editions', 'aria-label': 'ძველი და ახალი წესის შედარება' },
    h('h3', null, 'ძველი და ახალი წესის შედარება'),
    h('div', { class: 'table-scroll' }, h('table', { class: 'etable' },
      h('thead', null, h('tr', null,
        h('th', { scope: 'col' }, ''),
        h('th', { scope: 'col', class: 'num ed-old' }, h('span', { class: 'ed-t' }, E.oldTitle), h('span', { class: 'ed-w' }, E.oldWhen), h('span', { class: 'ed-a' }, E.oldAct)),
        h('th', { scope: 'col', class: 'num ed-new' }, h('span', { class: 'ed-t' }, E.newTitle), h('span', { class: 'ed-w' }, E.newWhen), h('span', { class: 'ed-a' }, E.newAct)),
        h('th', { scope: 'col', class: 'num' }, 'სხვაობა'))),
      h('tbody', null, E.rows.map((x) => h('tr', { class: x.strong ? 'strong' : null, 'data-edition-row': x.key },
        h('th', { scope: 'row' }, x.label),
        val(x.old, x.oldRaw, `edition-old-${x.key}`), val(x.new, x.newRaw, `edition-new-${x.key}`),
        h('td', { class: 'num diff' + (x.diff && x.diff.startsWith('-') ? ' neg' : x.diff ? ' pos' : ''), 'data-value': x.diff ?? '', 'data-testid': `edition-diff-${x.key}` }, signedText(x.diff))))))),
    h('p', { class: 'tiny muted' }, E.oldAvailable ? E.note : 'ძველი წესით ამ დაწესებულებისთვის თანხა ვერ დადგინდა.'));
}

function card(label, value, raw, sub, testid, big = false) {
  return h('div', { class: 'rcard' + (big ? ' big' : ''), 'data-testid': testid ?? null },
    h('span', { class: 'rc-label' }, label),
    h('span', { class: 'rc-value' + (raw != null && String(raw).startsWith('-') ? ' neg' : ''), 'data-value': raw ?? '' }, value),
    sub ? h('span', { class: 'rc-sub' }, sub) : null);
}

export function renderResult(M, { onPdf, onPrint, onCompare }) {
  const { cur, m, ed } = M;
  const detId = uid('det');
  const det = h('div', { id: detId, class: 'details', hidden: true },
    h('table', { class: 'calc' }, h('tbody', null, M.rows.map((x) => h('tr', { 'data-component': x.k },
      h('th', { scope: 'row' }, h('span', { class: 'sym' }, x.k), ' ', x.label), h('td', { 'data-value': x.raw ?? '' }, x.text))))),
    h('p', { class: 'formula' }, 'D = H × A × K × (1 + 7% × C) · T = D × E · S = D − T + F'),
    M.baseNote ? h('p', { class: 'tiny muted' }, `H: ${M.baseNote}`) : null,
    M.hasEdu ? h('p', { class: 'small' }, `სწავლა: ანაზღაურდება თვეში ${cur === 'USD' ? '750 USD' : '690 EUR'}-მდე სრულად, ზედმეტის 80%.`) : null,
    h('p', { class: 'tiny muted' }, 'თანხები ითვლება ზუსტად და მრგვალდება 2 ათწილადამდე.'));
  const detBtn = h('button', { type: 'button', class: 'btn ghost', 'aria-expanded': 'false', 'aria-controls': detId, 'data-testid': 'how' }, 'როგორ დაითვალა');
  detBtn.addEventListener('click', () => { det.hidden = !det.hidden; detBtn.setAttribute('aria-expanded', String(!det.hidden)); });
  const pdfBtn = h('button', { type: 'button', class: 'btn', 'data-testid': 'pdf-download' }, 'PDF ჩამოტვირთვა');
  pdfBtn.addEventListener('click', () => onPdf(pdfBtn));
  const printBtn = h('button', { type: 'button', class: 'btn ghost', 'data-testid': 'print' }, 'ბეჭდვა');
  printBtn.addEventListener('click', onPrint);
  const cmpBtn = h('button', { type: 'button', class: 'btn ghost', 'data-testid': 'compare-open' }, 'შედარება');
  cmpBtn.addEventListener('click', onCompare);

  return [
    h('h2', { tabindex: '-1' }, 'შედეგი'),
    h('div', { class: 'print-only' }, h('table', { class: 'inputs' }, h('tbody', null, M.inputs.map(([k, x]) => h('tr', null, h('th', { scope: 'row' }, k), h('td', null, x)))))),
    h('div', { class: 'hero', 'aria-live': 'polite' },
      h('p', { class: 'hero-l' }, 'დარჩენილი თანხა ქირისა და სწავლის შემდეგ'),
      M.noRent || M.hero == null
        ? h('p', { class: 'hero-msg', 'data-testid': 'hero-remainder', 'data-value': '' }, M.noRent ? 'მიუთითეთ ქირა, რომ დარჩენილი თანხა გამოჩნდეს' : (M.missing || 'თანხა ვერ დადგინდა'))
        : h('p', { class: 'hero-v' }, h('span', { 'data-testid': 'hero-remainder', 'data-value': M.hero ?? '' }, M.hero == null ? '—' : `${core.formatAmount(M.hero)} ${cur}`), h('span', { class: 'per' }, ' / თვე')),
      h('p', { class: 'hero-n' }, M.noRent ? '' : 'სხვა ხარჯები (კვება, კომუნალური…) არ აკლდება.')),
    M.noRent || M.hero == null ? null : renderChain(M.chain, cur, { loading: M.mdLoading }),
    M.why ? h('p', { class: 'muted small' }, M.why) : null,
    h('div', { class: 'rcards' },
      card(M.noRent ? 'ყოველთვიური სამივლინებო თანხა (ქირის გარეშე)' : 'ყოველთვიური სამივლინებო თანხა', M.S == null ? '—' : `${core.formatAmount(M.S)} ${cur}`, M.S, M.noRent ? 'ქირის ანაზღაურება არ შედის' : 'ქირის ანაზღაურების ჩათვლით', 'S-card', true),
      M.noRent ? card('ქირის ანაზღაურება', '—', null, 'ქირა არ არის მითითებული', 'F')
        : h('div', { class: 'rcard rent-card', 'data-testid': 'rent-breakdown' },
          h('span', { class: 'rc-label' }, 'ბინის ქირა თვეში'),
          h('span', { class: 'rc-value', 'data-value': M.chain.rent.G ?? '' }, fmt(M.chain.rent.G, cur)),
          h('ul', { class: 'rb' }, M.rentRows.map((x) => h('li', { class: x.strong ? 'strong' : null },
            h('span', null, x.label), h('span', { 'data-value': x.value ?? '', 'data-testid': x.label.startsWith('სულ') ? 'F-value' : null }, fmt(x.value, cur)))))),
      card('სწავლის ანაზღაურება', M.hasEdu ? fmt(ed.total, cur) : '—', M.hasEdu ? v(ed.total) : null, M.hasEdu ? `თქვენი წილი: ${fmt(ed.personal, cur)}` : 'სწავლის ხარჯი არ არის მითითებული', 'edu')),
    h('span', { hidden: true, 'data-testid': 'S', 'data-value': M.S ?? '' }),
    renderEditions(M.editions),
    M.ot.length || M.ins.length ? h('section', { class: 'onetime' },
      M.ot.length ? [h('h3', null, 'ერთჯერადი'), h('ul', { class: 'olist' }, M.ot.map((x) => h('li', null,
        h('span', null, x.label, x.sub ? h('span', { class: 'small muted block' }, x.sub) : null), h('strong', { 'data-value': x.raw ?? '' }, x.value))))] : null,
      M.ins.length ? [h('h3', null, 'დაზღვევა — წლიური ლიმიტი (მაქსიმუმი, არა გასაცემი თანხა)'),
        h('ul', { class: 'olist' }, M.ins.map((p) => h('li', null, h('span', null, p.name, p.entered ? h('span', { class: 'small muted block' }, `ანაზღაურდება: ${p.reimb == null ? '—' : core.formatAmount(p.reimb) + ' ' + cur}`) : null),
          h('strong', { 'data-value': p.cap ?? '' }, p.cap == null ? 'მიუთითეთ ასაკი' : `${core.formatAmount(p.cap)} ${cur} / წელი`))),
        h('li', { class: 'total' }, h('span', null, 'ოჯახის ჯამური წლიური ლიმიტი'), h('strong', null, M.insCapTotal == null ? '—' : `${core.formatAmount(M.insCapTotal)} ${cur} / წელი`)),
        M.insReimbTotal != null ? h('li', { class: 'total' }, h('span', null, 'ანაზღაურდება სულ (შეყვანილი პოლისებით)'), h('strong', null, `${core.formatAmount(M.insReimbTotal)} ${cur}`)) : null)] : null) : null,
    M.city ? h('section', { class: 'mcard mres', 'data-testid': 'market-result', 'aria-live': 'polite' },
      h('h3', null, `ცხოვრების ღირებულება — ${M.city}`), marketTiles(M.md, M.beds, { loading: M.mdLoading, familyCount: M.familyCount })) : null,
    h('div', { class: 'actions no-print' }, pdfBtn, printBtn, detBtn, cmpBtn),
    det,
    M.baseNote ? h('p', { class: 'base-note', 'data-testid': 'base-note' }, M.baseNote) : null,
  ];
}

const MONTHS_FROM = ['იანვრიდან', 'თებერვლიდან', 'მარტიდან', 'აპრილიდან', 'მაისიდან', 'ივნისიდან', 'ივლისიდან', 'აგვისტოდან', 'სექტემბრიდან', 'ოქტომბრიდან', 'ნოემბრიდან', 'დეკემბრიდან'];
const intAmount = (x) => { const s = core.formatAmount(x); return s.endsWith('.00') ? s.slice(0, -3) : s; };
/** საბაზისო თანხის შენიშვნა (ბრძანება №01-407) — რიცხვები და თარიღი core.baseAmountInfo-დან; თუ არ არის — null. */
export function baseNoteText(data) {
  const info = typeof core.baseAmountInfo === 'function' ? (c) => core.baseAmountInfo(data, c)
    : (c) => (data.baseAmounts || []).find((b) => b.currency === c) || null; // სარეზერვო: იგივე ნორმატიული ჩანაწერი
  const e = info('EUR'); const u = info('USD');
  if (!e?.amount || !u?.amount || !e.effectiveFrom) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(e.effectiveFrom);
  const when = m ? `${m[1]} წლის ${Number(m[3])} ${MONTHS_FROM[Number(m[2]) - 1]}` : e.effectiveFrom;
  const order = e.orderRef ?? e.order ?? (/№\s?[\d-]+/.exec(e.citation ?? '')?.[0]?.replace(/\s/, '') || '№01-407');
  return `გაანგარიშება ეფუძნება ბრძანება ${order}-ით განსაზღვრულ საბაზისო თანხას (${intAmount(e.amount)} EUR / ${intAmount(u.amount)} USD), რომელიც ამოქმედდება ${when}.`;
}
