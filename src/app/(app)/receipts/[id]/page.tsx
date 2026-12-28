import { ReceiptPage } from "@/features/purchases/pages";
export const metadata = { title: "Goods receipts" };
export default function Page({ params, searchParams }: PageProps<"/receipts/[id]">) { return <ReceiptPage params={params} searchParams={searchParams} />; }
