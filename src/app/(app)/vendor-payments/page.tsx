import { VendorPaymentList } from "@/features/purchases/pages";
export const metadata = { title: "Vendor payments" };
export default function Page({ searchParams }: PageProps<"/vendor-payments">) { return <VendorPaymentList searchParams={searchParams} />; }
