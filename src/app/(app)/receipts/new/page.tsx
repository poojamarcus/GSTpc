import { ReceiptNew } from "@/features/purchases/pages";
export const metadata = { title: "Receive goods" };
export default function Page({ searchParams }: PageProps<"/receipts/new">) { return <ReceiptNew searchParams={searchParams} />; }
