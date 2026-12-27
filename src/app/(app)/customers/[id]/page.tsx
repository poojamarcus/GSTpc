import { PartyEdit } from "@/features/parties/pages";
export const metadata = { title: "Customers" };
export default function Page({ params }: PageProps<"/customers/[id]">) { return <PartyEdit kind="customers" params={params} />; }
