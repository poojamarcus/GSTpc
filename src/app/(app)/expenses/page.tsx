import { ExpenseList } from "@/features/purchases/pages";
export const metadata = { title: "Expenses" };
export default function Page({ searchParams }: PageProps<"/expenses">) { return <ExpenseList searchParams={searchParams} />; }
