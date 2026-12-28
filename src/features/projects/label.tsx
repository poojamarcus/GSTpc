import Link from "next/link";
import { Card } from "@/components/ui/page";
import type { ProjectPick } from "@/server/projects/load";
import { SetProject } from "./controls";

/** Shows which project a finished record belongs to, and lets an editor change it. */
export function ProjectCard({ table, id, projectId, projects, editable }: { table: string; id: string; projectId: string | null | undefined; projects: ProjectPick[]; editable: boolean }) {
  const now = projects.find((p) => p.id === projectId);
  if (!now && (!editable || !projects.length)) return null;
  return <Card title="Project"><div className="space-y-3">{now && <p><Link href={`/projects/${now.id}`} className="text-brand underline">{now.name}</Link></p>}
    {editable && <SetProject key={projectId ?? ""} table={table} id={id} projectId={projectId ?? ""} projects={projects} />}</div></Card>;
}
