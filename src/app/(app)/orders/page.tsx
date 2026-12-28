import { OrderList } from "@/features/purchases/pages";
export const metadata = { title: "Purchase orders" };
export default function Page({ searchParams }: PageProps<"/orders">) { return <OrderList searchParams={searchParams} />; }
