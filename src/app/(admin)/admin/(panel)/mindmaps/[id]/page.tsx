import Link from "next/link";
import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/supabase/admin";
import { newMindmapNodes, type Mindmap } from "@/lib/work";
import Icon from "@/components/admin/Icon";
import MindmapEditor from "@/components/admin/MindmapEditor";

export default async function MindmapPage({ params }: { params: Promise<{ id: string }> }) {
  await requireAdmin();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const { data, error } = await db().from("mindmaps").select("*").eq("id", id).maybeSingle();
  if (error) return <p className="notice notice--error">Mindmapu sa nepodarilo načítať: {error.message}</p>;
  if (!data) notFound();
  const map = data as Mindmap;
  const nodes = Array.isArray(map.nodes) && map.nodes.length ? map.nodes : newMindmapNodes(map.title);

  return (
    <>
      <Link href="/admin/mindmaps" className="crumb"><Icon name="back" size={14} />Mindmapy</Link>
      <MindmapEditor id={map.id} title={map.title} nodes={nodes} updatedAt={map.updated_at} />
    </>
  );
}
