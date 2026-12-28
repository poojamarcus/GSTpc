import { BillPage } from "@/features/purchases/pages";
export const metadata = { title: "Vendor bills" };
export default function Page({ params, searchParams }: PageProps<"/bills/[id]">) { return <BillPage params={params} searchParams={searchParams} />; }
