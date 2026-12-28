import { ReceiptList } from "@/features/purchases/pages";
export const metadata = { title: "Goods receipts" };
export default function Page({ searchParams }: PageProps<"/receipts">) { return <ReceiptList searchParams={searchParams} />; }
