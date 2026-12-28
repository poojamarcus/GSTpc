import { OrderPage } from "@/features/purchases/pages";
export const metadata = { title: "Purchase orders" };
export default function Page({ params, searchParams }: PageProps<"/orders/[id]">) { return <OrderPage params={params} searchParams={searchParams} />; }
