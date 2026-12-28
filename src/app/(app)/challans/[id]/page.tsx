import { DocumentPage } from "@/features/sales/pages";
export const metadata = { title: "Delivery challans" };
export default function Page({ params, searchParams }: PageProps<"/challans/[id]">) { return <DocumentPage section="challans" params={params} searchParams={searchParams} />; }
