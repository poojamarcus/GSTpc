import { DocumentPage } from "@/features/sales/pages";
export const metadata = { title: "Quotations" };
export default function Page({ params, searchParams }: PageProps<"/quotations/[id]">) { return <DocumentPage section="quotations" params={params} searchParams={searchParams} />; }
