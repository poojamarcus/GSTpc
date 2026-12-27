import { PageHead } from "@/components/ui/page";
import { requireScreen } from "@/server/session";
import { ImportForm } from "./controls";

export const metadata = { title: "Import from Excel" };
export default async function Import() {
  await requireScreen("/import");
  return <><PageHead title="Import from Excel" intro="Download a template, fill it in and upload it. You see what will happen before anything is saved." /><ImportForm /></>;
}
