import { DocumentList } from "@/features/sales/pages";
export const metadata = { title: "Delivery challans" };
export default function Page({ searchParams }: PageProps<"/challans">) { return <DocumentList section="challans" searchParams={searchParams} />; }
