import { EwayList } from "@/features/gov/pages";
export const metadata = { title: "E-way bills" };
export default function Page({ searchParams }: PageProps<"/eway-bills">) { return <EwayList searchParams={searchParams} />; }
