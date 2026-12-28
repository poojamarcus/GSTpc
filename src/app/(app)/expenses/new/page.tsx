import { ExpenseNew } from "@/features/purchases/pages";
export const metadata = { title: "Add an expense" };
export default function Page({ searchParams }: PageProps<"/expenses/new">) { return <ExpenseNew searchParams={searchParams} />; }
