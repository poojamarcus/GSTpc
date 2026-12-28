import { DocumentNew } from "@/features/sales/pages";
export const metadata = { title: "New" };
export default function Page({ searchParams }: PageProps<"/invoices/new">) { return <DocumentNew section="invoices" searchParams={searchParams} />; }
