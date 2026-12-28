import { PaymentNew } from "@/features/payments/pages";
export const metadata = { title: "Record payment" };
export default function Page({ searchParams }: PageProps<"/payments/new">) { return <PaymentNew searchParams={searchParams} />; }
