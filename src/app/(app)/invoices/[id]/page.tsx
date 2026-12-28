import { DocumentPage } from "@/features/sales/pages";
export const metadata = { title: "Invoices" };
export default function Page({ params, searchParams }: PageProps<"/invoices/[id]">) { return <DocumentPage section="invoices" params={params} searchParams={searchParams} />; }
