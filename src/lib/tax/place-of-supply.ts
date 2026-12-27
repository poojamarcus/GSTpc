import { OUTSIDE_INDIA } from "./states";

export type SupplyPlaceInput = {
  /** installed: solar EPC and works contracts, which stay at a site. */
  nature: "goods" | "service" | "installed";
  supplierState: string;
  billToState: string;
  shipToState?: string;
  /** Goods delivered to someone else on the buyer's instruction. */
  shipToThirdParty?: boolean;
  /** Where the work is, for "installed" and for services on a building or land. */
  siteState?: string;
  export?: boolean;
};
export type SupplyPlace = { state: string; reason: string };

/** Suggests the place of supply. A different choice needs a recorded reason. */
export function placeOfSupply(i: SupplyPlaceInput): SupplyPlace {
  if (i.export) return { state: OUTSIDE_INDIA, reason: "Export: outside India" };
  if (i.nature === "installed") {
    if (!i.siteState) throw new Error("Choose the state where the site is");
    return { state: i.siteState, reason: "Work at a site: the state where the site is (IGST Act s.10(1)(d), s.12(3))" };
  }
  if (i.nature === "service") {
    return i.siteState
      ? { state: i.siteState, reason: "Service on a building or land: the state where it is (IGST Act s.12(3))" }
      : { state: i.billToState, reason: "Service: the customer's state (IGST Act s.12(2))" };
  }
  if (i.shipToThirdParty) return { state: i.billToState, reason: "Delivered to a third party for the buyer: the buyer's state (IGST Act s.10(1)(b))" };
  return { state: i.shipToState ?? i.billToState, reason: "Goods: the state where delivery ends (IGST Act s.10(1)(a))" };
}
