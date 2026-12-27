# GST rules used by this app

Each rule shows where it was read and when. **Confirmed** means read at an official source. **Not confirmed** means the app uses it, but no official text could be opened from the build workspace. Your CA should check every "Not confirmed" row, and the questions at the end, before the first real invoice.

All sources below were read on 27-12-2026.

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
| Tax rounded to the nearest paisa for each line and each tax; invoice total rounded to the nearest rupee and shown as round-off | **Not confirmed** | Our reading of CGST Act, section 170 |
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

## Questions for your CA

1. Which rate and SAC apply to your electrical supply-and-installation contracts?
2. Which rate applies to inverters, batteries and mounting structures when you sell them alone, and when you sell them as part of a solar system?
3. When does the 70:30 solar split apply to you, what must the contract say, and is the 30% service part still at 18%?
4. Which SAC and rate apply to AMC and service visits?
5. Is rounding each invoice to the nearest rupee acceptable, with round-off shown?
6. Is your turnover for HSN and e-invoicing below 5 crore in every year since 2017-18?
7. Do you file monthly or quarterly (QRMP)?
