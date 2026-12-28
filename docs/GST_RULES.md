# GST rules used by this app

Each rule shows where it was read and when. **Confirmed** means read at an official source. **Not confirmed** means the app uses it, but no official text could be opened from the build workspace. Your CA should check every "Not confirmed" row, and the questions at the end, before the first real invoice.

Sources were read on 27-12-2026. The sales document rules were read on 28-12-2026.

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
| E-way bill validity: 1 day for each 200 km or part | **Not confirmed** | The official site refused the connection. To be confirmed before Phase 5 |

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
