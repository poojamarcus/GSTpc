import { DocumentNew } from "@/features/sales/pages";
export const metadata = { title: "New" };
export default function Page({ searchParams }: PageProps<"/challans/new">) { return <DocumentNew section="challans" searchParams={searchParams} />; }
