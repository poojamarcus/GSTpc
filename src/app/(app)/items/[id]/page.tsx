import { ItemEdit } from "@/features/items/pages";
export const metadata = { title: "Item" };
export default function Page({ params }: PageProps<"/items/[id]">) { return <ItemEdit params={params} />; }
