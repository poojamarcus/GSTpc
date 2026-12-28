import { OrderNew } from "@/features/purchases/pages";
export const metadata = { title: "New purchase order" };
export default function Page({ searchParams }: PageProps<"/orders/new">) { return <OrderNew searchParams={searchParams} />; }
