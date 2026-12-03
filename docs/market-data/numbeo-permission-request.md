# წერილის პროექტი Numbeo-სთვის (ნებართვის თხოვნა)

გასაგზავნად: **contact@numbeo.com** (თქვენი ელფოსტიდან). ტექსტი ინგლისურადაა; ჩაასწორეთ ხელმოწერა და, საჭიროებისამებრ, აღწერა.

---

**Subject:** Permission request — non-commercial use of Numbeo cost-of-living data in a free public calculator

Dear Numbeo team,

I maintain a free, non-commercial web calculator that helps Georgian diplomatic staff estimate their rotation (long-term posting) allowances under the applicable Georgian ministerial orders. Next to the official allowance figures, the calculator shows indicative living-cost information for about 80 cities (rent for 1- and 3-bedroom apartments, monthly utilities for 85 m², internet, meal prices, a grocery item sum and your cost-of-living indices), always with the attribution "Source: Numbeo.com" and a link to the city page.

We recently reviewed your Terms of Use and understand that automated collection and public republication require your prior written permission. We would therefore like to ask:

1. Whether you would grant permission for this non-commercial use: displaying the above values (with attribution and links) in the calculator, a downloadable offline HTML version of it, and storing them in the calculator's public source-code repository (github.com/hanzzo12/biblaia).
2. If yes, whether we may keep obtaining the data monthly via a third-party tool (Apify, "automation-lab/numbeo-scraper"), or whether you prefer that we use your API — and, if so, which plan you would recommend for about 80 cities refreshed once a month and whether it would allow this public, non-commercial display.
3. If no, please let us know, and we will remove Numbeo data from the public repository and pages.

No user data is collected and the tool has no advertising or revenue. Until we hear from you, we have stopped adding new Numbeo data to the public repository.

Thank you for your time and for the work behind Numbeo.

Kind regards,
[სახელი, გვარი]
[ელფოსტა]

---

პასუხის შემდეგ: `src/data/market/sources.json` → `numbeo.redistributionAllowed` და `status` განაახლეთ (ან მომწერეთ — განვაახლებ), დოკუმენტში `docs/market-data-audit.md` §„ლიცენზიები“ ჩაიწერება შედეგი.
