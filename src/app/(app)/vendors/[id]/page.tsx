import { PartyEdit } from "@/features/parties/pages";
export const metadata = { title: "Vendors" };
export default function Page({ params }: PageProps<"/vendors/[id]">) { return <PartyEdit kind="vendors" params={params} />; }
