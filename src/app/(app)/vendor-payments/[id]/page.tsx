import { VendorPaymentPage } from "@/features/purchases/pages";
export const metadata = { title: "Vendor payments" };
export default function Page({ params, searchParams }: PageProps<"/vendor-payments/[id]">) { return <VendorPaymentPage params={params} searchParams={searchParams} />; }
