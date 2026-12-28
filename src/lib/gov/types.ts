/** Codes used by the government portals. Names are ours; the numbers are the portal's. */
export const MODES = { road: "Road", rail: "Rail", air: "Air", ship: "Ship" } as const;
export type Mode = keyof typeof MODES;
export const MODE_CODE: Record<Mode, number> = { road: 1, rail: 2, air: 3, ship: 4 };
export const VEHICLE_TYPES = { regular: "Regular", odc: "Over-dimensional cargo (oversized load)" } as const;
export const VEHICLE_REASONS = { first: "First vehicle", breakdown: "Breakdown", transshipment: "Moved to another vehicle", other: "Other" } as const;
export const VEHICLE_REASON_CODE = { breakdown: "1", transshipment: "2", other: "3", first: "4" } as const;
export const EXTEND_REASONS = { calamity: "Natural calamity", law_order: "Law and order", transshipment: "Moved to another vehicle", accident: "Accident", other: "Other" } as const;
export const EXTEND_REASON_CODE = { calamity: 1, law_order: 2, transshipment: 4, accident: 5, other: 99 } as const;
export const CANCEL_REASONS = { duplicate: "Made twice", order_cancelled: "Order cancelled", mistake: "Typing mistake", other: "Other" } as const;
export type CancelReason = keyof typeof CANCEL_REASONS;
/** The two portals number the same reasons differently. */
export const EWAY_CANCEL_CODE: Record<CancelReason, number> = { duplicate: 1, order_cancelled: 2, mistake: 3, other: 4 };
export const IRN_CANCEL_CODE: Record<CancelReason, string> = { duplicate: "1", mistake: "2", order_cancelled: "3", other: "4" };
export const SENT_HOW = { email: "Email", whatsapp: "WhatsApp", print: "Printed copy", other: "Other" } as const;

export type EwayRow = {
  id: string; invoice_id: string | null; challan_id: string | null; status: "prepared" | "active" | "cancelled" | "closed" | "not_needed"; value: string;
  mode: Mode | null; vehicle_type: keyof typeof VEHICLE_TYPES; vehicle_number: string; transporter_id: string; transporter_name: string; transport_document: string; transport_document_date: string | null;
  distance_km: number | null; from_pincode: string | null; to_pincode: string | null; ship_to_gstin: string; purpose_note: string;
  number: string | null; generated_at: Date | null; valid_until: Date | null; source: string | null; is_test: boolean; ended_at: Date | null; reason: string | null;
};
export type EinvoiceRow = {
  id: string; invoice_id: string | null; note_id: string | null; status: "active" | "cancelled"; irn: string; ack_number: string; ack_at: Date; signed_qr: string; is_test: boolean; cancelled_at: Date | null; cancel_reason: string | null;
};
export const TEST_MARK = "TEST - NOT VALID";
