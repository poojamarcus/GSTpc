import { DocumentPage } from "@/features/sales/pages";
export const metadata = { title: "Credit and debit notes" };
export default function Page({ params, searchParams }: PageProps<"/notes/[id]">) { return <DocumentPage section="notes" params={params} searchParams={searchParams} />; }
