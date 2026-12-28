import { BillList } from "@/features/purchases/pages";
export const metadata = { title: "Vendor bills" };
export default function Page({ searchParams }: PageProps<"/bills">) { return <BillList searchParams={searchParams} />; }
