import { ExpensePage } from "@/features/purchases/pages";
export const metadata = { title: "Expenses" };
export default function Page({ params, searchParams }: PageProps<"/expenses/[id]">) { return <ExpensePage params={params} searchParams={searchParams} />; }
