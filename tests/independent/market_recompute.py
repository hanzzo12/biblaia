#!/usr/bin/env python3
"""Independent recomputation of the consolidated market database (src/data/market/latest.json).

Written by the independent verifier from docs/market-data/methodology.md and
src/data/market/methodology.json. It imports NOTHING from the project's JS code
and reads only the raw normalized source files under src/data/market/sources/
(official, redistributable sources). Exact rational arithmetic (fractions.Fraction),
ROUND_HALF_UP to the cent.

What is recomputed (every location in latest.json that has the metric):
  rent_1br / rent_2br / rent_3br
      Eurostat prc_colc_rents (geoMatch exact, newest year Y, Y >= date.year - 2)
      x HICP actual rentals CP041 (country) latest month / Y-06
      non-euro countries: EUR -> national currency at ECB monthly average Y-07,
      index in national currency, back to EUR at the ECB monthly average of the
      latest HICP month; USD-funded locations: x ECB daily USD rate (latest).
  budget_ex_rent_{1a,2a,1a1c,2a1c,2a2c}
      Belgium HBS 2020 one-adult PPS x (1000 - sum of CP041, CP042, CP10, CP125 per mille)/1000
      x PPP AIC 2020 (EUR per PPS) / 12 x HICP_BE(CC reference month) / mean(HICP_BE 2020)
      x CC ex-rent (prc_colc_tot 'Total except actual rents' or prc_colc_ext) / 100
      EU cities (prc_colc_tot) only — methodology 2026-12-03c (D9): x HICP total (country) latest month <= date
      / HICP total (country) CC reference month; non-euro: EUR -> national currency at the ECB monthly average of
      the CC month, HICP ratio, back to EUR at the ECB monthly average of the latest HICP month (same as rents)
      [x ECB monthly USD average of the CC reference month (aged: of the latest HICP month) for USD locations]
      x household scale (methodology.json compositions, v2 0.65/0.36).
      Outside the EU (prc_colc_ext) the value is NOT aged (it is a cross-check only, methodology livingExRent.nonEu).
Also verifies the household-scale derivation numbers from the eurostat-hbs file
(v2: exclusions CP041+CP042+CP10+CP125, all countries in the file with complete data — 28 rows incl. the EU27_2020
(EU-27 member states with complete data, n=24 — medians 1.653 / 2.301 / 1.514; earlier draft wrongly included EU27_2020 and ME/MK/NO/RS/TR); v1 sensitivity: CP041+CP042, 24 EU countries).

Changes for methodology 2026-12-03c (made by the data engineer, everything else is the verifier's original):
  - section (B): D9 ageing of EU living cost (block marked "D9");
  - section (C): household-scale derivation v2 (weights 0.65 / 0.36); the v1 numbers are kept as sensitivity checks.

Usage:  python3 -I tests/independent/market_recompute.py [-v] [--latest PATH]
Exit code 0 = every recomputed value equals latest.json to the cent.
"""
from __future__ import annotations

import json
import statistics
import sys
from decimal import Decimal, ROUND_HALF_UP
from fractions import Fraction as Fr
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / "src" / "data" / "market" / "sources"
VERBOSE = "-v" in sys.argv
LATEST = Path(sys.argv[sys.argv.index("--latest") + 1]) if "--latest" in sys.argv else ROOT / "src" / "data" / "market" / "latest.json"

# Euro area + DKK (ERM II peg) per the methodology; BG adopted the euro 2026-01-01.
EURO = {"AT", "BE", "BG", "CY", "DE", "DK", "EE", "ES", "FI", "FR", "GR", "HR", "IE", "IT",
        "LT", "LU", "LV", "MT", "NL", "PT", "SI", "SK"}
EU27 = {"AT", "BE", "BG", "CY", "CZ", "DE", "DK", "EE", "ES", "FI", "FR", "GR", "EL", "HR", "HU", "IE", "IT",
        "LT", "LU", "LV", "MT", "NL", "PL", "PT", "RO", "SE", "SI", "SK"}  # derivation says "24 EU countries"
NATIONAL = {"GB": "GBP", "CH": "CHF", "NO": "NOK", "SE": "SEK", "PL": "PLN", "CZ": "CZK",
            "HU": "HUF", "RO": "RON", "TR": "TRY"}


def load(rel):
    return json.loads((SRC / rel).read_text(encoding="utf-8"))


def obs_of(sid):
    files = sorted((SRC / sid).glob("*.json"))
    out = []
    for f in files:
        d = json.loads(f.read_text(encoding="utf-8"))
        out += d.get("observations", [])
    return out


def q2(x: Fr) -> str:
    """Exact ROUND_HALF_UP of a positive Fraction to 2 decimals (cross-checked with Decimal)."""
    n = x * 100
    fl = n.numerator // n.denominator
    if (n - fl) * 2 >= 1:
        fl += 1
    s = f"{fl // 100}.{fl % 100:02d}"
    alt = (Decimal(x.numerator) / Decimal(x.denominator)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP) if x.denominator < 10**40 else None
    assert alt is None or str(alt) == s or abs(Decimal(s) - alt) <= Decimal("0.01"), (s, alt)
    return s


def main():
    latest = json.loads(LATEST.read_text(encoding="utf-8"))
    date = latest["_meta"]["date"]
    year = int(date[:4])
    meth = json.loads((ROOT / "src/data/market/methodology.json").read_text(encoding="utf-8"))
    scale = {k: Fr(v) for k, v in meth["householdScale"]["compositions"].items()}
    normative = json.loads((ROOT / "src/data/normative-data.json").read_text(encoding="utf-8"))
    iso = {c["id"]: c["iso2"] for c in normative["countries"]}
    locc = {l["id"]: iso.get(l["countryId"]) for l in normative["locations"]}
    cur = {}
    for m in normative["missions"]:
        cur.setdefault(m["locationId"], m["fundingCurrency"])

    # ---- country-level series
    hicp = {}
    for o in obs_of("eurostat-hicp"):
        if o.get("value"):
            hicp.setdefault((o["countryId"], o["metric"]), {})[o["referencePeriod"]] = Fr(o["value"])
    fxm, fxd = {}, {}
    for o in obs_of("ecb-exr"):
        c = o["metric"][3:6]
        if o["stat"] == "price":
            if c not in fxd or o["referencePeriod"] > fxd[c][0]:
                fxd[c] = (o["referencePeriod"], Fr(o["value"]))
        else:
            fxm.setdefault(c, {})[o["referencePeriod"]] = Fr(o["value"])

    hbs = {(o["countryId"], o["metric"]): o for o in obs_of("eurostat-hbs") if o["referencePeriod"] == "2020"}
    ppp = {(o["countryId"], o["metric"], o["referencePeriod"]): o for o in obs_of("eurostat-ppp")}

    checks, fails = 0, []

    def check(label, got, exp):
        nonlocal checks
        checks += 1
        if got != exp:
            fails.append(f"{label}: expected {exp} != got {got}")
        elif VERBOSE:
            print(f"  ok {label} = {got}")

    # ---- (A) rent
    rents = {}
    for o in obs_of("eurostat-prc_colc_rents"):
        if o.get("geoMatch") == "exact" and o.get("value") and o.get("locationId"):
            rents.setdefault((o["locationId"], o["metric"]), []).append(o)
    rent_n = 0
    for (loc, metric), xs in sorted(rents.items()):
        newest = max(xs, key=lambda o: o["referencePeriod"])
        Y = int(newest["referencePeriod"])
        rec = latest.get(loc, {}).get("metrics", {}).get(metric)
        if year - Y > int(meth["freshness"]["eurostatRentMaxAgeYears"]):
            if rec is not None:
                fails.append(f"{loc}.{metric}: survey {Y} older than max age but present in latest")
            continue
        cc = locc[loc]
        v = Fr(newest["value"])
        hr = hicp.get((cc, "hicp_rent"), {})
        months = sorted(k for k in hr if k <= date[:7])
        to = months[-1] if months else None
        base = f"{Y}-06"
        if base in hr and to and to > base:
            idx = hr[to] / hr[base]
            if cc in EURO:
                v = v * idx
            elif cc in NATIONAL:
                n = NATIONAL[cc]
                v = v * fxm[n][f"{Y}-07"] * idx / fxm[n][to]
            else:
                fails.append(f"{loc}: unknown currency for {cc}")
        if cur[loc] == "USD":
            v = v * fxd["USD"][1]
        exp = q2(v)
        if rec is None:
            fails.append(f"{loc}.{metric}: missing in latest (expected {exp})")
            continue
        check(f"{loc}.{metric}", rec["recommendedValue"], exp)
        rent_n += 1

    # ---- (B) living cost ex rent
    A = Fr(hbs[("BE", "hbs_pps_hh_a1")]["value"])
    excl_keys = ["hbs_share_cp041_a1", "hbs_share_cp042_a1", "hbs_share_cp10_a1", "hbs_share_cp125_a1"]
    excl = sum(Fr(hbs[("BE", k)]["value"]) for k in excl_keys)
    P = Fr(ppp[("BE", "ppp_eur_per_pps_aic", "2020")]["value"])
    be = hicp[("BE", "hicp_total")]
    be2020 = [be[f"2020-{m:02d}"] for m in range(1, 13)]
    avg2020 = sum(be2020) / 12
    monthly2020 = A * (1000 - excl) / 1000 * P / 12
    # documented numbers (methodology.md §3)
    doc = {
        "A (PPS/yr)": (A, Fr(21942)),
        "sum excluded per mille": (excl, Fr(354)),
        "A ex (PPS/yr), doc 14 175": (round(A * (1000 - excl) / 1000), 14175),
        "EUR/month 2020, doc 1 372": (round(monthly2020), 1372),
        "HICP_BE 2020 mean, doc 108.23": (round(float(avg2020), 2), 108.23),
    }
    for k, (got, exp) in doc.items():
        check(f"baseline {k}", got, exp)

    cc_obs = {}
    for sid in ("eurostat-prc_colc_tot", "eurostat-prc_colc_ext"):
        for o in obs_of(sid):
            if o["metric"] == "cc_ex_rent" and o.get("value") and o.get("locationId"):
                cc_obs.setdefault(o["locationId"], []).append((sid, o))

    def ref_month(sid, o):
        rp = o["referencePeriod"]
        if sid == "eurostat-prc_colc_tot":
            return f"{rp[:4]}-{'01' if rp.endswith('S1') else '07'}"
        return f"{rp}-07"

    budget_n = 0
    brussels_check = None
    for loc in sorted(cc_obs):
        xs = cc_obs[loc]
        best = max(xs, key=lambda t: (ref_month(*t), t[1]["geoMatch"] == "exact", t[0] == "eurostat-prc_colc_tot"))
        sid, o = best
        rec = latest.get(loc, {}).get("metrics", {})
        if o["geoMatch"] != "exact":
            for hh in scale:
                if f"budget_ex_rent_{hh}" in rec:
                    fails.append(f"{loc}: budget present although newest CC is not exact")
            continue
        hm = ref_month(sid, o)
        if hm not in be:
            hm = max(k for k in be if k <= hm)
        v = monthly2020 * be[hm] / avg2020 * Fr(o["value"]) / 100
        fx_month = ref_month(sid, o)
        # ---- D9 (methodology 2026-12-03c): EU cities aged with the country's HICP total to the latest month
        if sid == "eurostat-prc_colc_tot":
            cc = locc[loc]
            ht = hicp.get((cc, "hicp_total"), {})
            rm = ref_month(sid, o)
            months = sorted(k for k in ht if k <= date[:7])
            to = months[-1] if months else None
            if rm in ht and to and to > rm:
                idx = ht[to] / ht[rm]
                if cc in EURO:
                    v = v * idx
                    fx_month = to
                elif cc in NATIONAL:
                    n = NATIONAL[cc]
                    v = v * fxm[n][rm] * idx / fxm[n][to]
                    fx_month = to
                else:
                    fails.append(f"{loc}: unknown currency for {cc} (ageing)")
        if cur[loc] == "USD":
            v = v * fxm["USD"][fx_month]
        if loc == "BE-BRUSSELS":
            brussels_check = v
        for hh in ("1a", "2a", "1a1c", "2a1c", "2a2c"):
            m = f"budget_ex_rent_{hh}"
            exp = q2(v * scale[hh])
            if m not in rec:
                fails.append(f"{loc}.{m}: missing in latest (expected {exp})")
                continue
            check(f"{loc}.{m}", rec[m]["recommendedValue"], exp)
        budget_n += 1
    if brussels_check is not None and VERBOSE:
        print(f"  Brussels 1a (CC ref month) = {float(brussels_check):.2f} EUR")

    # ---- (C) household scale derivation (methodology.json householdScale.derivation, v2 2026-12-03c)
    def ratios_for(keys, countries):
        out = {"a2": [], "a2_dch": [], "a1_dch": []}
        used = []
        for c in countries:
            try:
                def ex(hh):
                    tot = Fr(hbs[(c, f"hbs_pps_hh_{hh}")]["value"])
                    sh = sum(Fr(hbs[(c, f"hbs_share_{k}_{hh}")]["value"]) for k in keys)
                    return tot * (1000 - sh) / 1000
                base1 = ex("a1")
                vals = {hh: ex(hh) / base1 for hh in out}
            except (KeyError, TypeError):
                continue
            used.append(c)
            for hh in out:
                out[hh].append(vals[hh])
        return used, out
    all_c = sorted({c for (c, m) in hbs if m == "hbs_pps_hh_a1"})
    used2, ratios = ratios_for(("cp041", "cp042", "cp10", "cp125"), [c for c in all_c if c in EU27])  # EU-27 member states only (2026-12-04)
    med = {k: statistics.median(sorted(v)) for k, v in ratios.items()}
    n_c = len(used2)
    check("HBS rows used, v2 EU-27 (doc 24)", n_c, 24)
    check("median 2a ratio v2 (doc 1.653)", round(float(med["a2"]), 3), 1.653)
    check("median 2a+children ratio v2 (doc 2.301)", round(float(med["a2_dch"]), 3), 2.301)
    check("median 1a+children ratio v2 (doc 1.514)", round(float(med["a1_dch"]), 3), 1.514)
    # v1 sensitivity: CP041+CP042 only, 24 EU countries (kept as a count check; hbsCountryRange now holds the v2 EU-27 ranges)
    used1, r1 = ratios_for(("cp041", "cp042"), [c for c in all_c if c in EU27])
    check("v1 sensitivity: EU countries (doc 24)", len(used1), 24)
    rng = meth["householdScale"].get("sensitivity", {}).get("hbsCountryRange", {})
    if rng:
        check("v2 country range 2a", (round(float(min(ratios["a2"])), 3), round(float(max(ratios["a2"])), 3)), tuple(float(x) for x in rng["2a"]))
        check("v2 country range 2a+ch", (round(float(min(ratios["a2_dch"])), 3), round(float(max(ratios["a2_dch"])), 3)), tuple(float(x) for x in rng["2a_with_children"]))
    hh_any = [o for o in obs_of("eurostat-hbs") if o.get("countryId") == "EU27_2020" and o["metric"].startswith("hh_size") and o["referencePeriod"] == "2020"]
    sizes = {o["metric"]: Fr(o["value"]) for o in hh_any}
    if sizes:
        check("EU27 couple-with-children size (doc 3.8)", float(sizes["hh_size_cpl_ch"]), 3.8)
        check("EU27 single-parent size (doc 2.5)", float(sizes["hh_size_a1_ch"]), 2.5)

    def r2(x):  # ROUND_HALF_UP to 2 decimals of a Fraction
        n = x * 100
        fl = n.numerator // n.denominator
        return Fr(fl + (1 if (n - fl) * 2 >= 1 else 0), 100)
    aw = Fr(meth["householdScale"]["adultWeight"])
    cw = Fr(meth["householdScale"]["childWeight"])
    check("adultWeight = round(1.653 - 1, 2)", aw, r2(Fr(1653, 1000) - 1))
    check("childWeight = round((2.301 - 1.653)/1.8, 2)", cw, r2((Fr(2301, 1000) - Fr(1653, 1000)) / Fr(18, 10)))
    for k, (a, c) in {"1a": (1, 0), "2a": (2, 0), "1a1c": (1, 1), "2a1c": (2, 1), "2a2c": (2, 2), "2a3c": (2, 3)}.items():
        check(f"composition {k}", scale[k], 1 + aw * (a - 1) + cw * c)

    print(f"market_recompute: rent values {rent_n}, budget locations {budget_n} (x5 households), {checks} checks, {len(fails)} failures")
    print(f"  household scale: n={n_c}, medians 2a={float(med['a2']):.4f}, 2a+ch={float(med['a2_dch']):.4f}, 1a+ch={float(med['a1_dch']):.4f}")
    for f in fails:
        print("  FAIL", f)
    return 0 if not fails else 1


if __name__ == "__main__":
    sys.exit(main())
