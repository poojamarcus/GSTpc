import { VendorPaymentNew } from "@/features/purchases/pages";
export const metadata = { title: "Record a vendor payment" };
export default function Page({ searchParams }: PageProps<"/vendor-payments/new">) { return <VendorPaymentNew searchParams={searchParams} />; }
