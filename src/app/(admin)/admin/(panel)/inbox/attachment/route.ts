import { NextResponse } from "next/server";
import { getAdmin } from "@/lib/auth";
import { mailConfig } from "@/lib/mail/config";
import { BrowseError, readAttachment } from "@/lib/mail/browse";

/** Schránka: downloads one attachment. Always as a download, never shown inline (an HTML file could run scripts). */
export async function GET(request: Request) {
  if (!(await getAdmin())) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const url = new URL(request.url);
  const folder = url.searchParams.get("f") ?? "INBOX";
  const uid = Number(url.searchParams.get("m"));
  const index = Number(url.searchParams.get("i"));
  if (!Number.isInteger(uid) || uid < 1 || !Number.isInteger(index) || index < 0) return NextResponse.json({ error: "bad_request" }, { status: 400 });
  const config = await mailConfig();
  if (!config) return NextResponse.json({ error: "not_configured" }, { status: 503 });
  try {
    const file = await readAttachment(config, folder, uid, index);
    if (!file) return NextResponse.json({ error: "not_found" }, { status: 404 });
    const ascii = file.filename.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
    return new NextResponse(new Uint8Array(file.content), {
      headers: {
        "Content-Type": "application/octet-stream",
        "Content-Disposition": `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(file.filename)}`,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
      },
    });
  } catch (err) {
    const message = err instanceof BrowseError ? err.message : "Prílohu sa nepodarilo načítať.";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
