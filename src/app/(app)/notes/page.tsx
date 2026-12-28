import { DocumentList } from "@/features/sales/pages";
export const metadata = { title: "Credit and debit notes" };
export default function Page({ searchParams }: PageProps<"/notes">) { return <DocumentList section="notes" searchParams={searchParams} />; }
