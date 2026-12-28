import { ReportPage } from "@/features/reports/pages";
export const metadata = { title: "Report" };
export default function Page({ params, searchParams }: PageProps<"/reports/[name]">) { return <ReportPage params={params} searchParams={searchParams} />; }
