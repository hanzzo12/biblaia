#!/usr/bin/env python3
"""Independent checks of the consolidated market database (verifier; no project JS imported except
running the project's own CLI validator as a black box).

  1. schema: `node scripts/market/validate.mjs --sources` exits 0
  2. traceability: every non-null recommendedValue has >= 1 sourceValue with sourceId + http(s) url; every
     sourceId is in sources.json with redistributionAllowed === true; every non-computed sourceValue is found
     verbatim (sourceId, value, referencePeriod, url) in src/data/market/sources/<sourceId>/*.json
  3. identification: an `exact` sourceValue comes from an observation whose locationId is THIS location;
     no exact rent/CC observation is shared by two locations; non-exact (capital/country/region) data are never
     presented as an exact-confidence value (fallback or confidence <= low or a geoMatch warning);
     sourceGeo of exact Eurostat matches names the city (name_en / altNames); no Georgian (GE-*) location
  4. currency: every ecb-exr sourceValue equals the ECB file; money metrics are in the location's funding
     currency unless flagged `not_converted`; fx_<CUR>_per_EUR = latest ECB daily rate
  5. units: one unit per metric (month / index / kWh / trip / rate ...)
  6. incomplete data: no recommendedValue is 0; null <=> confidence insufficient; source files hold null, never "0"
  7. licence: no numbeo / icsc / oecd source in latest.json, runtime.json; no ICSC/OECD files in the repo;
     numbeo-audit file is values-free; quality-report has percentages only
  8. runtime.json is a faithful subset of latest.json (same values/confidences)

Usage:  python3 -I tests/independent/market_checks.py
"""
from __future__ import annotations

import json
import re
import subprocess
import sys
import unicodedata
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
M = ROOT / "src" / "data" / "market"
fails: list[str] = []
n_checks = 0


def ok(cond, msg):
    global n_checks
    n_checks += 1
    if not cond:
        fails.append(msg)


def norm(t):
    t = unicodedata.normalize("NFKD", t).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z]+", " ", t).strip()


# Eurostat's endonyms that are not in normative-data altNames (verified by hand: EL_CAP = Athens, MX_CAP = Mexico City, UZ_CAP = Tashkent)
ALIASES = {"GR-ATHENS": {"athina"}, "MX-MEXICO-CITY": {"mexico"}, "UZ-TASHKENT": {"toshkent"}}


def rj(p):
    return json.loads(Path(p).read_text(encoding="utf-8"))


latest = rj(M / "latest.json")
runtime = rj(M / "runtime.json")
sources = rj(M / "sources.json")["sources"]
normative = rj(ROOT / "src/data/normative-data.json")
locs = {l["id"]: l for l in normative["locations"]}
fund = {}
for m in normative["missions"]:
    fund.setdefault(m["locationId"], m["fundingCurrency"])

# ---- raw observation index
raw = {}
by_loc_exact = {}
for f in sorted((M / "sources").glob("*/*.json")):
    d = rj(f)
    sid = d.get("sourceId")
    for o in d.get("observations", []):
        raw.setdefault((sid, o.get("value"), o.get("referencePeriod"), o.get("url")), []).append(o)
        if o.get("locationId") and o.get("geoMatch") == "exact" and sid.startswith("eurostat-prc_colc") and o.get("value"):
            by_loc_exact.setdefault((sid, o["metric"], o["referencePeriod"], o.get("sourceGeo")), set()).add(o["locationId"])
        # 6. source files: null, never "0"
        v = o.get("value")
        # true published zeros are allowed only for HBS budget shares (e.g. CZ/MT impute no rent: CP042 = 0 per mille)
        zero_ok = isinstance(v, str) and re.fullmatch(r"0(\.0+)?", v) and str(o.get("metric", "")).startswith("hbs_share_")
        ok(v is None or zero_ok or (isinstance(v, str) and re.fullmatch(r"\d+(\.\d+)?", v) and re.search(r"[1-9]", v)), f"{f.name}: bad value {v!r} ({o.get('metric')}, {o.get('locationId') or o.get('countryId')})")

# 1. schema / CLI validator
p = subprocess.run(["node", "scripts/market/validate.mjs", "--sources", "--quiet"], cwd=ROOT, capture_output=True, text=True)
ok(p.returncode == 0, f"validate.mjs exit {p.returncode}: {p.stdout[-400:]} {p.stderr[-400:]}")

# ECB file
ecb = {}
for f in (M / "sources/ecb-exr").glob("*.json"):
    for o in rj(f)["observations"]:
        ecb[(o["metric"][3:6], o["referencePeriod"], o["stat"])] = o["value"]
daily = {}
for (c, rp, st), v in ecb.items():
    if st == "price" and (c not in daily or rp > daily[c][0]):
        daily[c] = (rp, v)

units = {}
for loc, rec in latest.items():
    if loc == "_meta":
        continue
    ok(not loc.startswith("GE-"), f"{loc}: Georgian location in market DB")
    ok(loc in fund, f"{loc}: not a mission location")
    ok(rec["currency"] == fund.get(loc), f"{loc}: currency {rec['currency']} != funding {fund.get(loc)}")
    names = {norm(locs[loc]["name_en"]), *[norm(a) for a in locs[loc].get("altNames") or []], *ALIASES.get(loc, set())}
    for metric, m in rec["metrics"].items():
        tag = f"{loc}.{metric}"
        rv = m.get("recommendedValue")
        # 6
        ok(rv is None or (isinstance(rv, str) and re.search(r"[1-9]", rv) and float(rv) > 0), f"{tag}: zero/invalid value {rv!r}")
        ok((rv is None) == (m["confidence"] == "insufficient"), f"{tag}: null <=> insufficient violated")
        ok(m["confidence"] in ("high", "medium", "low", "insufficient"), f"{tag}: confidence enum")
        # 5
        units.setdefault(metric, set()).add(m["unit"])
        # 2
        svs = m.get("sourceValues") or []
        if rv is not None:
            ok(len(svs) >= 1, f"{tag}: no sourceValues")
        for s in svs:
            sid = s.get("sourceId")
            ok(bool(sid) and re.match(r"https?://", s.get("url") or ""), f"{tag}: sourceValue without sourceId/url")
            ok(sid in sources and sources[sid].get("redistributionAllowed") is True, f"{tag}: source {sid} not redistributable / unknown")
            if s.get("stat") != "computed":
                hit = raw.get((sid, s.get("value"), s.get("referencePeriod"), s.get("url")))
                ok(bool(hit), f"{tag}: sourceValue {sid}={s.get('value')} ({s.get('referencePeriod')}) not found in raw files")
                # 3. exact must be this location
                if hit and s.get("geoMatch") == "exact":
                    ok(any(o.get("locationId") == loc for o in hit), f"{tag}: exact sourceValue belongs to {[o.get('locationId') for o in hit]}")
                if hit and s.get("geoMatch") == "exact" and sid.startswith("eurostat-prc_colc"):
                    geo = norm(s.get("sourceGeo") or "")
                    ok(any(n in geo for n in names), f"{tag}: exact sourceGeo {s.get('sourceGeo')!r} does not name {names}")
            # 4. ECB values identical to the ECB file
            if sid == "ecb-exr":
                cur = s.get("currency")
                key = (cur, s["referencePeriod"], "price" if re.fullmatch(r"\d{4}-\d{2}-\d{2}", s["referencePeriod"]) else "average")
                ok(ecb.get(key) == s["value"], f"{tag}: ECB {key} {s['value']} != file {ecb.get(key)}")
        # 3. non-exact primary never shown as exact-quality
        prim = [s for s in svs if s.get("role") == "primary"] or svs[:1]
        if prim and prim[0].get("geoMatch") in ("capital", "country", "region") and not metric.startswith(("budget_", "rent_", "fx_")):
            ok(m.get("fallback") or m["confidence"] in ("low", "insufficient") or any("geoMatch" in w for w in m.get("warnings", [])),
               f"{tag}: {prim[0].get('geoMatch')} data without flag")
        if prim and prim[0].get("geoMatch") == "capital":
            ok(m.get("fallback") is True and m.get("fallbackFrom"), f"{tag}: capital data not flagged fallback/fallbackFrom")
        if metric.startswith(("rent_1br", "rent_2br", "rent_3br", "budget_ex_rent", "cc_")):
            ok(prim[0].get("geoMatch") == "exact" or m.get("fallback"), f"{tag}: rent/budget/cc from non-exact geo without fallback")
        # 4. currency of money metrics
        if m["unit"] in ("month", "trip", "kWh", "Mcf", "m3") and m.get("currency"):
            ok(m["currency"] == rec["currency"] or any(w.startswith("not_converted") for w in m.get("warnings", [])),
               f"{tag}: currency {m['currency']} != {rec['currency']} without not_converted warning")
        fm = re.fullmatch(r"fx_([A-Z]{3})_per_EUR", metric)
        if fm:
            ok(daily.get(fm.group(1), (None, None))[1] == rv, f"{tag}: fx {rv} != ECB daily {daily.get(fm.group(1))}")
        # 8. runtime subset
        rm = runtime.get(loc, {}).get("metrics", {}).get(metric)
        if rm is not None:
            ok(rm.get("recommendedValue") == rv and rm.get("confidence") == m["confidence"], f"{tag}: runtime differs from latest")

for metric, us in units.items():
    ok(len(us) == 1, f"{metric}: several units {us}")
for loc, r in runtime.items():
    if loc != "_meta":
        ok(loc in latest, f"runtime has {loc} not in latest")
for k, ls in by_loc_exact.items():
    ok(len(ls) == 1, f"exact observation {k} assigned to several locations {sorted(ls)}")

# 7. licence boundary
blob = {"latest": (M / "latest.json").read_text(encoding="utf-8"), "runtime": (M / "runtime.json").read_text(encoding="utf-8")}
for name, s in blob.items():
    for bad in ('"numbeo"', '"icsc', '"oecd', "icsc_pai", "icsc_rpi", "oecd_pli", "oecd_cpl"):
        ok(bad not in s, f"{name}.json mentions {bad}")
tracked = subprocess.run(["git", "ls-files"], cwd=ROOT, capture_output=True, text=True).stdout.split("\n")
untracked = subprocess.run(["git", "ls-files", "--others", "--exclude-standard"], cwd=ROOT, capture_output=True, text=True).stdout.split("\n")
for f in tracked + untracked:
    ok(not re.search(r"(^|/)(icsc-(pai|rpi)|oecd-ppp)/", f), f"ICSC/OECD data file in repo: {f}")
audit = M / "sources/numbeo-audit/2026-12-02.json"
if audit.exists():
    a = rj(audit)
    for city, c in a.get("cities", {}).items():
        for metric, x in (c.get("metrics") or {}).items():
            for k in ("value", "low", "high", "apifySnapshotValue", "userSnapshotValueInCur"):
                ok(x.get(k) is None, f"numbeo-audit {city}.{metric}.{k} carries a value")
qr = rj(M / "quality-report.json")
for loc, row in (qr.get("vsNumbeo", {}).get("perCity") or {}).items():
    for k, v in row.items():
        ok(isinstance(v, (int, float)) and abs(v) < 1000, f"quality-report vsNumbeo {loc}.{k} not a percentage: {v}")

print(f"market_checks: {n_checks} checks, {len(fails)} failures")
for f in fails[:200]:
    print("  FAIL", f)
sys.exit(1 if fails else 0)
