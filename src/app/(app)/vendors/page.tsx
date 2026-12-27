import { PartyList } from "@/features/parties/pages";
export const metadata = { title: "Vendors" };
export default function Page({ searchParams }: PageProps<"/vendors">) { return <PartyList kind="vendors" searchParams={searchParams} />; }
