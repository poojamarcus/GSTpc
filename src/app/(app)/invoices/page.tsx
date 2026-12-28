import { DocumentList } from "@/features/sales/pages";
export const metadata = { title: "Invoices" };
export default function Page({ searchParams }: PageProps<"/invoices">) { return <DocumentList section="invoices" searchParams={searchParams} />; }
