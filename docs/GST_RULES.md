# GST rules used by this app

Each rule shows where it was read and when. **Confirmed** means read at an official source. **Not confirmed** means the app uses it, but no official text could be opened from the build workspace. Your CA should check every "Not confirmed" row, and the questions at the end, before the first real invoice.

Sources were read on 27-12-2026. The sales, e-way bill, e-invoice and return rules were read on 28-12-2026.

## Rates

| Rule | Status | Source |
|---|---|---|
| Solar panels, solar power generators and other listed renewable devices: 5% from 22-09-2025 | Confirmed | [Notification 9/2025-Integrated Tax (Rate)](https://courier.cbic.gov.in/advisory/2025/NOTIFICATION%20NO.%209_2025-INTEGRATED%20TAX%20(RATE)%20-1759486719.pdf), Schedule I, S. No. 437 |
| Solar supplied with installation: 70% of the value is treated as goods, 30% as service | Confirmed | Same notification, explanation to S. No. 437 |
| The 30% service part is taxed at 18% | **Not confirmed** | S. No. 437 points to S. No. 38 of Notification 8/2017-Integrated Tax (Rate), whose current text was not opened |
| Solar devices at 12% from 01-10-2021 to 21-09-2025 | **Not confirmed** | Needed only for old documents |
| Sold alone, these headings are listed at 18%: 7308 (steel structures), 7610 (aluminium structures), 8504 (inverters, transformers), 8507 (batteries), 8537 (control panels), 8541 (semiconductors not listed elsewhere), 8544 (cables) | Confirmed | Same notification, Schedule II, S. Nos. 286, 339, 477, 480, 509, 513, 516 |
| Rate and SAC for electrical works | **Not confirmed** | The app gives no default |

The app never picks a rate for inverters, batteries, structures or electrical works. It shows a warning and you choose. Rates are dated rows on the Tax rates screen, and the document date picks the row.

## Calculation

| Rule | Status | Source |
|---|---|---|
| Same state: CGST and SGST (or UTGST), half each. Different state, SEZ or export: IGST | **Not confirmed** at source | IGST Act, sections 7 and 8 |
| Goods: place of supply is where delivery ends | **Not confirmed** at source | IGST Act, section 10(1) |
| Services on a building or site: place of supply is the site | Confirmed | IGST Act, section 12(3), on the CBIC site |
| Tax rounded to the nearest paisa for each line and each tax; invoice total rounded to the nearest rupee and shown as round-off | Rounding to the nearest rupee, 50 paise up, confirmed. Applying it to the invoice total is our reading | [CGST Act 2017 as enacted](https://www.gstcouncil.gov.in/sites/default/files/2024-04/annexure-3_cgst-act_2017.pdf), section 170 |
| A discount on the whole invoice, and freight, are spread over the lines by value | App design | Ask your CA if you charge freight separately |

## Documents and codes

| Rule | Status | Source |
|---|---|---|
| Invoice number: consecutive, at most 16 characters, unique in a financial year | Confirmed | CGST Rule 46(b), CBIC page dated 23-11-2022. Later amendments were not checked |
| HSN digits: 4 up to 5 crore turnover in the previous year, 6 above | Confirmed | [GSTN advisory of 25-04-2025](https://tutorial.gst.gov.in/), which cites Notification 78/2020-Central Tax |
| GSTIN: state code, PAN, entity number, Z, check character | Check character method **not confirmed** at source | Widely published method, tested in the app and the database |
| State codes | Partly confirmed | The e-way bill and e-invoice portals differ for Daman and Diu (25 or 26), so the app accepts both |
| Unit codes (UQC) | **Not confirmed** | Common codes only. To be checked against the official list before returns are built |

## Sales documents (Phase 3)

The texts below are official but old: later amendments were **not checked**. Your CA should confirm that nothing changed.

| Rule | Status | Source |
|---|---|---|
| What an invoice must show, including the wording for SEZ and export | Confirmed as of 2021 | [CGST Rules, Part A, as of 01-06-2021](https://www.gstcouncil.gov.in/sites/default/files/2024-04/01062021-cgst-rules-2017-part-a-rules.pdf), Rule 46 |
| One invoice-cum-bill of supply for an unregistered customer who buys taxable and exempt items | Confirmed as of 2021 | Same, Rule 46A |
| Three copies for goods, two for services | Confirmed as of 2021 | Same, Rule 48 |
| Bill of supply for exempt items | Confirmed as of 2021 | Same, Rule 49 |
| Receipt voucher for an advance; if the place is not known, it is treated as inter-state | Confirmed as of 2021 | Same, Rule 50 |
| Credit and debit notes must name the original invoice and its date | Confirmed as of 2021 | Same, Rule 53 |
| Delivery challan: when it may be used, contents and three copies | Confirmed as of 2021 | Same, Rule 55 |
| Service invoice within 30 days of the service | Confirmed as of 2021. The app does not enforce it | Same, Rule 47 |
| Last date for a credit note that lowers your tax | **Not confirmed**. The date was amended after 2017. The app does not enforce it | [CGST Act 2017 as enacted](https://www.gstcouncil.gov.in/sites/default/files/2024-04/annexure-3_cgst-act_2017.pdf), section 34 |
| No GST on an advance for goods, GST on an advance for services | **Not confirmed** | Commonly cited: Notification 66/2017-Central Tax |
| Services not on a site: place of supply is the customer's state | **Not confirmed** at source | IGST Act, section 12(2) |

The app does not make refund vouchers (Rule 51). If you return an advance, ask your CA for the document.

## Purchases (Phase 4)

| Rule | Status | Source |
|---|---|---|
| Micro and small vendors must be paid by the date agreed in writing, never later than 45 days after you accept the goods or work; within 15 days if nothing is agreed in writing. Medium vendors are not covered | **Not confirmed** at source. Two guides agree | MSMED Act 2006, section 15, read through [TaxGuru's guide](https://taxguru.in/income-tax/msme-45-day-payment-rule-suppliers-guide-recovering-overdue-dues.html) |
| A late payment to a micro or small vendor counts as an income tax expense only in the year it is paid | **Not confirmed** at source | [TaxGuru on the Finance Ministry's reply](https://taxguru.in/income-tax/finance-ministry-clarifies-section-43bh-45-day-msme-payment-rule.html). The section was renumbered in the Income-tax Act 2025 |
| Pay a vendor within 180 days of the bill date, or return the input credit until you pay | Confirmed as enacted in 2017. Later amendments were not checked | [CGST Act 2017 as enacted](https://www.gstcouncil.gov.in/sites/default/files/2024-04/annexure-3_cgst-act_2017.pdf), section 16(2) |
| Credit is usually blocked on most cars, food, club fees, health and life insurance, building work, personal use, and lost or gifted goods | Confirmed as enacted in 2017. Later amendments were not checked | Same, section 17(5) |
| Last date to claim credit for a bill | **Not confirmed**. The date was amended after 2017. The app does not enforce it | Same, section 16(4) |
| CGST and SGST of another state cannot be claimed. Unregistered and composition vendors cannot charge GST | Our reading of the Act. **Not confirmed** | The app refuses both |

- The days (15, 45 and 180) are dated rows on the Company settings screen. A change in law is added with its start date, and older bills keep the old limit.
- The app counts the MSME limit from "Goods or work accepted on", which you type.
- The app never decides whether credit may be claimed. You choose for each line: claim, blocked, after reverse charge, or not decided yet.
- Vendor GST may differ from the app's calculation by up to Rs 1, because programs round differently. This tolerance is our choice.
- With reverse charge you may have to make your own invoice and payment voucher (section 31(3)(f) and (g)). **The app does not make these.**

## E-way bills and e-invoices (Phase 5)

"Rules" below means the [CGST Rules, Part A, as of 01-06-2021](https://www.gstcouncil.gov.in/sites/default/files/2024-04/01062021-cgst-rules-2017-part-a-rules.pdf). Later amendments were **not checked**. The e-way bill and e-invoice portals refused connections from the build workspace.

| Rule | Status | Source |
|---|---|---|
| E-way bill needed when goods are worth more than Rs 50,000, tax included, services and exempt goods left out when invoiced together | Confirmed as of 2021 | Rules, 138(1) and Explanation 2 |
| Goods sent to another state for job work need one at any value | Confirmed as of 2021 | Rules, 138(1) |
| Validity: 1 day for each 200 km or part; 20 km for over-dimensional cargo; each day ends at midnight of the following day | Confirmed as of 2021 | Rules, 138(10) |
| Vehicle to be added within 15 days; cancellation within 24 hours | Confirmed as of 2021 | Rules, 138(9) |
| Extension up to 8 hours after expiry | Confirmed as of 2021 | Rules, 138(10) |
| Extension from 8 hours before expiry; document not older than 180 days; no extension beyond 360 days | **Not confirmed** at source | From the build brief |
| Some states have a different limit inside the state | **Not confirmed**. The app uses Rs 50,000 until the founder adds a state's limit with its source | [IndiaFilings](https://www.indiafilings.com/learn/eway-bill-limit). Sources differ, and West Bengal reportedly changed in June 2026 ([Taxscan](https://www.taxscan.in/top-stories/west-bengal-lowers-eway-bill-threshold-for-intrastate-goods-movement-from-lakh-to-from-june1-1446463)) |
| Ship-to GSTIN and closing an e-way bill: on hold, no new date found | **Not confirmed** at source | [Tally](https://tallysolutions.com/gst/bill-to-ship-to-e-way-bill-compliance/), [Taxmann](https://www.taxmann.com/post/blog/gstn-issues-api-advisory-for-ship-to-gstin-capture-and-voluntary-ewb-closure). Off by default in Company settings |
| Where e-invoicing applies, an invoice without an IRN is not an invoice | Confirmed as of 2021 | Rules, 48(4) and (5) |
| E-invoicing applies above Rs 5 crore turnover in any year since 2017-18, to business and export sales and their notes | **Not confirmed** at source | From the build brief |
| Turnover of Rs 10 crore or more: register within 30 days. IRN cancelled only within 24 hours | **Not confirmed** at source | From the build brief |

**Portal files**

- E-invoice: which fields are needed and their lengths were read in Notification 60/2020-Central Tax (FORM GST INV-01). The short names in the JSON file were **not** read officially.
- E-way bill: the file layout (version 1.0.0621) was **not** read officially.
- Both layouts follow current open-source billing software. The app checks every file against our own copy of the layout, not the government's schema. **Upload one file of each kind on the portal as a trial before relying on them.**
- Total value on an e-way bill equals the printed invoice. Services on the same invoice and round-off go under "other value".
- A solar 70:30 line is sent as two e-invoice lines, one for goods and one for service.
- A recorded signed QR must match the document's number, GSTIN, total and IRN. The app does not verify the government's digital signature on it.

## Returns (Phase 6)

"Rules" means the same text as above, as of 01-06-2021; later amendments were **not checked**. "Portal guide" means the [GSTR-1 guide](https://tutorial.gst.gov.in/userguide/returns/GSTR_1.htm) and its [page on filling the tables](https://tutorial.gst.gov.in/userguide/returns/Creation_of_Outward_Supplies_Return_in_GSTR-1.htm).

| Rule | Status | Source |
|---|---|---|
| GSTR-1 due on the 11th; quarterly on the 13th after the quarter | Confirmed | Portal guide |
| Quarterly filers may report business invoices monthly (IFF) from the 1st to the 13th, up to Rs 50 lakh a month; these are not repeated in the quarter's GSTR-1 | Confirmed as of 2021 | Rules, 59(2) and (3) |
| GSTR-1 is refused when an earlier GSTR-3B is not filed | Confirmed as of 2021 | Rules, 59(6) |
| GSTR-3B due on the 20th; quarterly on the 22nd or 24th, by state | Confirmed as of 2021. The states are a list in Settings | Rules, 61(1) |
| PMT-06 for the first two months of a quarter due on the 25th | Confirmed as of 2021 | Rules, 61(3) |
| Sales to unregistered buyers in other states are listed one by one above Rs 1 lakh, from August 2024 (Rs 2.5 lakh before) | Confirmed | Portal guide |
| HSN summary split into registered and unregistered buyers from May 2025; table 13 is compulsory | Confirmed | Portal guide |
| Order of credit: IGST first, for IGST and then CGST and SGST; CGST and SGST never pay each other; reverse charge only in cash | Confirmed as of 2021 | Rules, 88A, with sections 49, 49A and 49B |
| GSTR-3B table 3 is filled from GSTR-1 and locked; corrections before filing go through GSTR-1A | **Not confirmed**. GSTR-1A itself is in the portal guide | [asbanka.com](https://asbanka.com/2026/06/23/gstr-3b-hard-locking-gstr-1a-ims-itc/) |
| Input credit locked to GSTR-2B | **Not confirmed**. Sources disagree. A setting, off by default; the app warns either way | [indefine.in](https://indefine.in/gstr-3b-hard-locking-september-2026/), [gstrecopro.in](https://gstrecopro.in/blogs/gstr-3b-hard-locking-2026-guide) |
| An invoice left untouched in IMS counts as accepted | **Not confirmed** | Same guides |
| No return can be filed more than three years after its due date | **Not confirmed** at source | [ClearTax](https://cleartax.in/s/gstr-1) |
| GSTR-9 and 9C due on 31 December; GSTR-9 optional up to Rs 2 crore, 9C above Rs 5 crore | **Not confirmed** at source | [Taxmann](https://www.taxmann.com/post/blog/gstr-9-due-date), [studycaller.com](https://studycaller.com/news/gstr-9-due-31-december-2026-rs-2-crore-exempt-gstr-9c-above-rs-5-crore) |

- Due days and limits are dated rows on the Company settings screen. A single extension by the government is recorded on the return itself, with its notification.
- The GSTR-1 file for the portal follows the layout used by current open-source software. It was **not** checked against an official schema. **Upload one as a trial and compare the totals before relying on it.**
- The GSTR-2B reader was tried on sample files in the current and the older JSON layout, and on Excel. It has not seen a file of your own GSTIN.
- **Not prepared:** amendments of earlier returns (tables 9A, 9C, 10), refund vouchers, GSTR-1A, and the figures of GSTR-9 and 9C.
- For a quarterly filer, the HSN summary and documents issued cover the whole quarter, while business invoices already in the IFF are left out of the invoice tables.
- Challans marked "supply, invoice to follow" are left out of the documents issued table.
- In the Tally files, bank payments use one ledger named "Bank (choose yours)". The files were checked for balance, but never imported in Tally.

## Dashboard, stock and projects (Phase 7)

These are the app's own methods, not GST rules.

| What | How | Status |
|---|---|---|
| Estimated GST | Tax on sales and reverse charge, less credit in GSTR-3B 4(A), after reversals in 4(B). Leaves out the portal's credit balance, interest and typed figures | App design |
| Credit at risk | Credit claimed on bills that are missing or different in an imported GSTR-2B. Months without an import are shown as not checked | App design |
| Stock value | First in, first out from approved bills, without GST that can be claimed. The rest at the item's purchase price. Vendor credit notes do not lower it | App design; your CA decides the closing stock |
| Project profit | Sales before GST, less bills, expenses, and general stock used at its average price | App design |

## Old records brought in from Excel (Phase 8)

These are the app's own methods, not GST rules.

- An old invoice, note or bill keeps its number, date and amounts. The app recalculates the tax from the rate on the row and refuses a row that does not fit.
- Old documents count in returns, reports and balances of their month. No PDF, e-way bill or e-invoice is made for them: the original is where you made it.
- "Compare with the returns you filed" compares the taxable value and each tax with what you type from the portal. It does not compare invoice by invoice.
- Marking an old month as filed locks it like any other.

## Questions for your CA

1. Which rate and SAC apply to your electrical supply-and-installation contracts?
2. Which rate applies to inverters, batteries and mounting structures when you sell them alone, and when you sell them as part of a solar system?
3. When does the 70:30 solar split apply to you, what must the contract say, and is the 30% service part still at 18%?
4. Which SAC and rate apply to AMC and service visits?
5. Is rounding each invoice to the nearest rupee acceptable, with round-off shown?
6. Is your turnover for HSN and e-invoicing below 5 crore in every year since 2017-18?
7. Do you file monthly or quarterly (QRMP)?
8. Is GST due on advances you receive for services, for goods and for solar EPC contracts? The app offers all three and you choose.
9. What is the last date for issuing a credit note, and when must the customer reverse their credit first?
10. Please check one sample PDF of each document: invoice, bill of supply, credit note, debit note, delivery challan and receipt voucher.
11. Do you buy anything under reverse charge (for example transport, legal fees or rent)? If so, who makes the self-invoice?
12. Which of your usual purchases have blocked credit?
13. Are the 15 and 45 day limits right for your vendors, and from which day do they count?
14. When a vendor's credit note arrives, does the 180-day rule apply only to the rest of the bill?
15. What is the e-way bill limit inside your state, and which notification sets it?
16. Please check the "Not confirmed" e-way bill and e-invoice limits: 180 days, 360 days, 8 hours before expiry, 24 hours for an IRN, and 30 days to register.
17. On an e-way bill for an invoice with goods and services, is it right to show the services under "other value"?
18. Do goods you carry to your own project site need an e-way bill from a challan, and what reason should be written?
19. Should credit be claimed only for bills in GSTR-2B? This decides the setting.
20. For quarterly filing, should the HSN summary and documents issued in GSTR-1 cover the whole quarter, as the app does?
21. Please import one month's Tally files into a copy of the company and check the ledger names and entries.
22. Which challans belong in table 13, and how do you want a refunded advance reported?
23. Do you need GSTR-9 this year, and who prepares it?
24. Is 30 November after the year still the last date to claim credit on an old bill?
25. Is first in, first out the right way to value your stock, and may the app's figure be used for closing stock?
26. How long must records be kept: 8 years, or longer?
27. Is the activity log enough for your kind of company? See "One honest limit" in LAUNCH.md.
28. The app starts in the middle of a year. Is it right that old invoices are imported and stay on the returns you already filed?
