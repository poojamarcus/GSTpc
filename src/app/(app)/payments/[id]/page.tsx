import { PaymentPage } from "@/features/payments/pages";
export const metadata = { title: "Payment" };
export default function Page({ params, searchParams }: PageProps<"/payments/[id]">) { return <PaymentPage params={params} searchParams={searchParams} />; }
