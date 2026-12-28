import { DocumentList } from "@/features/sales/pages";
export const metadata = { title: "Quotations" };
export default function Page({ searchParams }: PageProps<"/quotations">) { return <DocumentList section="quotations" searchParams={searchParams} />; }
