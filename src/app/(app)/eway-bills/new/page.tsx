import { EwayNew } from "@/features/gov/pages";
export const metadata = { title: "New e-way bill" };
export default function Page({ searchParams }: PageProps<"/eway-bills/new">) { return <EwayNew searchParams={searchParams} />; }
