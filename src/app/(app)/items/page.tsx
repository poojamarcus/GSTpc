import { ItemList } from "@/features/items/pages";
export const metadata = { title: "Items and services" };
export default function Page({ searchParams }: PageProps<"/items">) { return <ItemList searchParams={searchParams} />; }
