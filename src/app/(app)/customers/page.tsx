import { PartyList } from "@/features/parties/pages";
export const metadata = { title: "Customers" };
export default function Page({ searchParams }: PageProps<"/customers">) { return <PartyList kind="customers" searchParams={searchParams} />; }
