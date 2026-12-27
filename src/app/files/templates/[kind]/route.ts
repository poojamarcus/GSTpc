import { EDITORS } from "@/lib/roles";
import { writeSheet } from "@/server/excel";
import { COLUMNS, HELP, type ImportKind } from "@/server/masters/import";
import { notFound, routeSession, xlsx } from "@/server/route";

export async function GET(_: Request, { params }: RouteContext<"/files/templates/[kind]">) {
  const { kind } = await params;
  if (!(await routeSession(EDITORS.import)) || !Object.hasOwn(COLUMNS, kind)) return notFound();
  return xlsx(await writeSheet(kind, COLUMNS[kind as ImportKind], [], HELP[kind as ImportKind]), `${kind}-template.xlsx`);
}
