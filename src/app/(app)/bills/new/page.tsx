import { BillNew } from "@/features/purchases/pages";
export const metadata = { title: "Enter a vendor bill" };
export default function Page({ searchParams }: PageProps<"/bills/new">) { return <BillNew searchParams={searchParams} />; }
