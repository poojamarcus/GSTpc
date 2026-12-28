import { DocumentNew } from "@/features/sales/pages";
export const metadata = { title: "New" };
export default function Page({ searchParams }: PageProps<"/quotations/new">) { return <DocumentNew section="quotations" searchParams={searchParams} />; }
