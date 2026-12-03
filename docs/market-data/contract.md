# საბაზრო მონაცემების ერთიანი ბაზა — გუნდის საერთო კონტრაქტი (v1)

ხელმძღვანელის დოკუმენტი. ყველა აგენტი ამ ფორმატით აწვდის მონაცემს. ფილიალი: `feature/market-data-quality`.
ნორმატიული მონაცემები (`src/data/normative-data.json`, ბრძანება №01-82/№01-407, K, E, H) **არ იცვლება**.

## 0. უცვლელი წესები

1. რიცხვი მხოლოდ წყაროდან: URL/ცხრილის კოდი + თარიღი. AI-ის „შეფასება“, მეხსიერებიდან რიცხვი, წყაროს გარეშე მნიშვნელობა — **აკრძალულია**.
2. არარსებული მონაცემი = `null` (არასოდეს `0` ან გამოგონილი).
3. ტოკენები/გასაღებები არ იწერება ფაილებში; რეპო საჯაროა.
4. წყაროს წვდომის შეზღუდვის გვერდის ავლა (bot-დაცვა, login, CAPTCHA, robots-ის აკრძალვა) — **აკრძალულია**. თუ გვერდი იბლოკება — ეს ჩაიწერება შეზღუდვად.
5. ყველა წყაროსთვის ჩაიწერება ლიცენზია/გამოყენების პირობები (`sources.json`): `redistributionAllowed: true|false|"unclear"`. `false`/`"unclear"` წყაროს ნედლი რიცხვები საჯარო რეპოში **ახალი** ფაილით არ ემატება ხელმძღვანელის გადაწყვეტილებამდე.
6. თარიღები: `referencePeriod` (რომელ პერიოდს ეხება მონაცემი, მაგ. `2024`, `2026-S1`, `2026-10`) ≠ `retrievedAt` (როდის ჩამოვტვირთეთ, `YYYY-MM-DD`).
7. min/max გამოქვეყნებული დიაპაზონი ≠ სტატისტიკური ინტერვალი: `range.type` = `"published-min-max"` | `"interquartile"` | `"computed-ci95"` | `null`.

## 1. ქალაქები

80 უნიკალური `locationId` (`src/data/normative-data.json` → `missions[].locationId`, დაფინანსების ვალუტა `fundingCurrency`). წყაროს საკუთარი ქალაქის კოდი/სახელი ინახება `sourceGeo`-ში. ქალაქი **არ ენაცვლება** სხვა ქალაქით: თუ წყაროს აქვს მხოლოდ დედაქალაქი/რეგიონი/ქვეყანა — `geoMatch: "capital"`, `"region"` (შტატი/ოლქი) ან `"country"` (არა `"exact"`).

## 2. დაკვირვების ფორმატი (თითო წყაროს ნორმალიზებული ფაილი)

`src/data/market/sources/<sourceId>/<referencePeriod-or-date>.json`:

```json
{
  "sourceId": "eurostat-prc_colc_rents",
  "retrievedAt": "2026-12-02",
  "script": "scripts/market/fetch-eurostat.mjs",
  "observations": [
    {
      "locationId": "AT-VIENNA",
      "sourceGeo": "Wien",
      "geoMatch": "exact",
      "metric": "rent_1br",
      "value": "1234.56",
      "currency": "EUR",
      "unit": "month",
      "stat": "average",
      "referencePeriod": "2024",
      "n": null,
      "range": { "low": null, "high": null, "type": null },
      "url": "https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/prc_colc_rents?...",
      "table": "prc_colc_rents",
      "page": null,
      "notes": ""
    }
  ]
}
```

- `value` — ათწილადი სტრიქონი (წერტილით, გამყოფის გარეშე); ინდექსისთვის `unit: "index"` და `base` (მაგ. `"Brussels=100"`, `"New York=100"`).
- `stat`: `average` | `median` | `index` | `tariff` | `price` | `computed`.
- ქვეყნის დონის სერიები (HICP, HBS, PPP): `locationId: null`, `countryId` (ISO-2 ან `EU27_2020`), `locationIds` (ჩვენი ლოკაციები ამ ქვეყანაში), `geoMatch: "country"|"aggregate"` — თითო ლოკაციაზე გაშლა consolidator-ის საქმეა.

## 3. მეტრიკების ლექსიკონი

| metric | აღწერა | ერთეული |
| --- | --- | --- |
| `rent_centre_1br`, `rent_outside_1br`, `rent_centre_3br`, `rent_outside_3br` | Numbeo-ს სტილის ქირა (ცენტრი/გარეუბანი) | თვე |
| `rent_1br`, `rent_2br`, `rent_3br` | ბინა საძინებლების მიხედვით, უბნის დაზუსტების გარეშე (მაგ. Eurostat-ის სააგენტოს კვლევა) | თვე |
| `utilities_85m2`, `internet`, `mobile` | კომუნალური (ელ., გათბ./გაგრ., წყალი, ნარჩენი), ინტერნეტი, მობილური | თვე |
| `electricity_kwh`, `gas_kwh` | ოფიციალური ტარიფი (შინამეურნეობა) | kWh |
| `transport_single`, `transport_monthly`, `fuel_litre` | ტრანსპორტი, საწვავი | ერთეული/თვე/ლიტრი |
| `meal_inexpensive`, `meal_midrange_2` | რესტორანი | ერთეული |
| `groceries_items_sum` | Numbeo-ს „Markets“ ერთეულების ფასების ჯამი (არა თვიური ხარჯი) | ჯამი |
| `grocery_<item>` | პროდუქტის ერთეულის ფასი (მაგ. `grocery_milk_1l`) | ერთეული |
| `budget_ex_rent_<hh>` | თვიური ხარჯი ქირის გარეშე; `<hh>` = `1a`, `2a`, `1a1c`, `2a1c`, `2a2c`, `numbeo_single`, `numbeo_family4` | თვე |
| `idx_col_ex_rent` | ცხოვრების ღირებულება ქირის გარეშე (წყაროს ბაზით) | index |
| `idx_col_incl_rent`, `idx_rent`, `idx_groceries`, `idx_restaurants`, `idx_transport` | სხვა ინდექსები | index |
| `cc_total`, `cc_ex_rent` | Eurostat-ის კორექციის კოეფიციენტი (Brussels=100) | index |
| `icsc_pai`, `icsc_rpi`, `icsc_rpi_ex_housing`, `icsc_rpi_<group>` | ICSC Post Adjustment Index / Retail Price Index (ბაზა — წყაროს მიხედვით; ICSC-ის პირობები გავრცელებას კრძალავს — მხოლოდ შიდა შემოწმება, რეპოში არ ინახება) | index |
| `fx_<CUR>_per_EUR` | გაცვლითი კურსი | rate |

ახალი მეტრიკა საჭიროა? — დაამატე ცხრილში და მიუთითე ანგარიშში.

## 4. კონსოლიდირებული ჩანაწერი (`src/data/market/latest.json`)

```json
{
  "AT-VIENNA": {
    "currency": "EUR",
    "metrics": {
      "rent_centre_1br": {
        "recommendedValue": "1180.00", "currency": "EUR", "unit": "month",
        "range": { "low": null, "high": null, "type": null },
        "confidence": "high|medium|low|insufficient",
        "confidenceReason": "…", "method": "…", "referencePeriod": "2026-11", "retrievedAt": "2026-12-01",
        "sourceValues": [{ "sourceId": "…", "value": "…", "currency": "…", "referencePeriod": "…", "retrievedAt": "…", "url": "…", "geoMatch": "exact", "stat": "…", "n": null }],
        "sourceDisagreementPercent": null, "estimated": false, "fallback": false, "fallbackFrom": null, "warnings": []
      }
    }
  }
}
```

## 5. ფაილების განლაგება

```
src/data/market/
  latest.json            კონსოლიდირებული (აპი ამას კითხულობს)
  methodology.json       კატეგორიების წესები, წონები, სანდოობის კრიტერიუმები (მანქანურად)
  sources.json           წყაროები: URL, ლიცენზია, პერიოდულობა, redistributionAllowed
  city-mapping.json      locationId ↔ თითო წყაროს geo კოდი/სახელი + geoMatch
  quality-report.json    დაფარვა, სანდოობის განაწილება, წყაროთა განსხვავება, მოძველება
  schema.json            JSON Schema (latest.json-ისთვის)
  sources/<sourceId>/…   ნორმალიზებული დაკვირვებები (მხოლოდ redistributable)
  history/YYYY-MM-DD.json  latest.json-ის ასლები; changes/YYYY-MM-DD.json — ცვლილებების ანგარიში
scripts/market/          fetch-*.mjs, consolidate.mjs, validate.mjs (განმეორებით გაშვებადი)
docs/market-data/        კვლევის ჩანაწერები თითო წყაროზე; docs/market-data-audit.md — საბოლოო ანგარიში
```

## 6. აგენტების საზღვრები

- მკვლევრები წერენ მხოლოდ: `scripts/market/fetch-<source>.mjs`, `src/data/market/sources/<sourceId>/`, `docs/market-data/<source>.md`. სხვა ფაილებს **არ ცვლიან**, git-ში **არ აკომიტებენ**.
- ინჟინერი: `src/providers/`, `worker/`, `src/ui/`, `src/data/market/*.json` (გარდა `sources/`), `scripts/market/consolidate.mjs|validate.mjs`, ტესტები.
- კომიტები და push — მხოლოდ ხელმძღვანელი.
