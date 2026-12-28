import { PaymentList } from "@/features/payments/pages";
export const metadata = { title: "Payments" };
export default function Page({ searchParams }: PageProps<"/payments">) { return <PaymentList searchParams={searchParams} />; }
