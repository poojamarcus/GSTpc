import { EwayPage } from "@/features/gov/pages";
export const metadata = { title: "E-way bill" };
export default function Page({ params }: PageProps<"/eway-bills/[id]">) { return <EwayPage params={params} />; }
