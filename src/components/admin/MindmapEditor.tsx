"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import Icon from "./Icon";
import { MINDMAP_MAX_NODES, MINDNODE_MAX_TEXT, MIND_COLORS, type MindNode } from "@/lib/work";
import { saveMindmap, taskFromNode } from "@/app/(admin)/admin/work-actions";

type View = { x: number; y: number; k: number };
type Drag =
  | { kind: "node"; id: string; sx: number; sy: number; start: Map<string, { x: number; y: number }>; moved: boolean }
  | { kind: "pan"; sx: number; sy: number; start: View; moved: boolean };
type Save = { state: "saved" | "pending" | "saving" | "error"; at?: string; error?: string };

const ROOT_GAP = 250;
const GAP = 220;
const ROW = 54;
const MIN_K = 0.3;
const MAX_K = 2.5;

const newId = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `n${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
const clampK = (k: number) => Math.min(MAX_K, Math.max(MIN_K, k));
const time = (iso: string) => new Date(iso).toLocaleTimeString("sk-SK", { hour: "2-digit", minute: "2-digit" });

/** Every node under `id`, including it. */
function subtree(nodes: MindNode[], id: string): Set<string> {
  const out = new Set([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const n of nodes) if (n.parent && out.has(n.parent) && !out.has(n.id)) { out.add(n.id); grew = true; }
  }
  return out;
}

/** Tidy layout: first-level topics to the left or right of the root (as they are now), their branches stacked without overlaps. */
function arrange(nodes: MindNode[]): MindNode[] {
  const root = nodes.find((n) => n.parent === null);
  if (!root) return nodes;
  const kids = new Map<string, MindNode[]>();
  for (const n of nodes) if (n.parent) kids.set(n.parent, [...(kids.get(n.parent) ?? []), n]);
  for (const list of kids.values()) list.sort((a, b) => a.y - b.y);
  const height = new Map<string, number>();
  const measure = (n: MindNode): number => {
    const h = Math.max(ROW, (kids.get(n.id) ?? []).reduce((sum, c) => sum + measure(c), 0));
    height.set(n.id, h);
    return h;
  };
  const pos = new Map<string, { x: number; y: number }>([[root.id, { x: root.x, y: root.y }]]);
  const place = (n: MindNode, x: number, top: number, side: number) => {
    const h = height.get(n.id)!;
    pos.set(n.id, { x, y: top + h / 2 });
    let y = top + (h - (kids.get(n.id) ?? []).reduce((s, c) => s + height.get(c.id)!, 0)) / 2;
    for (const c of kids.get(n.id) ?? []) {
      place(c, x + side * GAP, y, side);
      y += height.get(c.id)!;
    }
  };
  for (const side of [1, -1]) {
    const topics = (kids.get(root.id) ?? []).filter((t) => (t.x >= root.x ? 1 : -1) === side);
    const total = topics.reduce((s, t) => s + measure(t), 0);
    let y = root.y - total / 2;
    for (const t of topics) {
      place(t, root.x + side * ROOT_GAP, y, side);
      y += height.get(t.id)!;
    }
  }
  return nodes.map((n) => ({ ...n, ...(pos.get(n.id) ?? {}) }));
}

export default function MindmapEditor({ id, title: initialTitle, nodes: initialNodes, updatedAt }: {
  id: string;
  title: string;
  nodes: MindNode[];
  updatedAt: string;
}) {
  const [nodes, setNodes] = useState(initialNodes);
  const [title, setTitle] = useState(initialTitle);
  const [selected, setSelected] = useState<string | null>(initialNodes.find((n) => n.parent === null)?.id ?? null);
  const [editing, setEditing] = useState<string | null>(null);
  const [view, setView] = useState<View>({ x: 0, y: 0, k: 1 });
  const [save, setSave] = useState<Save>({ state: "saved", at: updatedAt });
  const [toast, setToast] = useState<{ text: string; link?: boolean } | null>(null);
  const [rev, setRev] = useState(0);
  const revRef = useRef(0);
  revRef.current = rev;
  const savedRev = useRef(0);
  const saving = useRef(false);
  const canvas = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const viewRef = useRef(view);
  viewRef.current = view;
  const nodesRef = useRef(nodes);
  nodesRef.current = nodes;

  const root = nodes.find((n) => n.parent === null)!;
  const byId = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const sel = selected ? byId.get(selected) : undefined;

  /** Depth and the colour each node draws with: its own, else its branch's, else the topic's place in the palette. */
  const look = useMemo(() => {
    const topics = nodes.filter((n) => n.parent === root.id);
    const out = new Map<string, { depth: number; color: string }>();
    const resolve = (n: MindNode): { depth: number; color: string } => {
      const known = out.get(n.id);
      if (known) return known;
      let r: { depth: number; color: string };
      if (n.parent === null) r = { depth: 0, color: n.color ?? "#0c0c0e" };
      else {
        const p = byId.get(n.parent);
        const up = p ? resolve(p) : { depth: 0, color: "#0c0c0e" };
        const fallback = up.depth === 0 ? MIND_COLORS[Math.max(0, topics.indexOf(n)) % MIND_COLORS.length] : up.color;
        r = { depth: up.depth + 1, color: n.color ?? fallback };
      }
      out.set(n.id, r);
      return r;
    };
    nodes.forEach(resolve);
    return out;
  }, [nodes, byId, root.id]);

  const change = useCallback((next: MindNode[] | ((n: MindNode[]) => MindNode[])) => {
    setNodes(next);
    setRev((r) => r + 1);
  }, []);

  /* ---------- saving ---------- */

  useEffect(() => {
    if (rev === savedRev.current) return;
    setSave((s) => (s.state === "saving" ? s : { ...s, state: "pending" }));
    const timer = setTimeout(async function run() {
      if (saving.current) return void setTimeout(run, 300);
      saving.current = true;
      setSave((s) => ({ ...s, state: "saving" }));
      const target = rev;
      const res = await saveMindmap({ id, title: title.trim() || "Bez názvu", nodes: nodesRef.current });
      saving.current = false;
      if (res.ok) {
        savedRev.current = Math.max(savedRev.current, target);
        setSave({ state: savedRev.current === revRef.current ? "saved" : "pending", at: res.savedAt });
      } else setSave({ state: "error", error: res.error });
    }, 700);
    return () => clearTimeout(timer);
  }, [rev, id, title]);

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (revRef.current !== savedRev.current) e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);

  /* ---------- view ---------- */

  const fit = useCallback(() => {
    const el = canvas.current;
    const list = nodesRef.current;
    if (!el || list.length === 0) return;
    const xs = list.map((n) => n.x);
    const ys = list.map((n) => n.y);
    const [minX, maxX, minY, maxY] = [Math.min(...xs) - 130, Math.max(...xs) + 130, Math.min(...ys) - 50, Math.max(...ys) + 50];
    const { width, height } = el.getBoundingClientRect();
    const k = clampK(Math.min(width / (maxX - minX), height / (maxY - minY), 1.2));
    setView({ k, x: width / 2 - ((minX + maxX) / 2) * k, y: height / 2 - ((minY + maxY) / 2) * k });
  }, []);

  useLayoutEffect(fit, [fit]);

  const zoom = useCallback((factor: number, cx?: number, cy?: number) => {
    const el = canvas.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const px = cx ?? r.width / 2;
    const py = cy ?? r.height / 2;
    setView((v) => {
      const k = clampK(v.k * factor);
      return { k, x: px - ((px - v.x) * k) / v.k, y: py - ((py - v.y) * k) / v.k };
    });
  }, []);

  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      zoom(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)), e.clientX - r.left, e.clientY - r.top);
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [zoom]);

  /* ---------- dragging ---------- */

  useEffect(() => {
    const move = (e: PointerEvent) => {
      const d = drag.current;
      if (!d) return;
      const dx = e.clientX - d.sx;
      const dy = e.clientY - d.sy;
      if (!d.moved && Math.hypot(dx, dy) < 4) return;
      d.moved = true;
      if (d.kind === "pan") setView({ ...d.start, x: d.start.x + dx, y: d.start.y + dy });
      else {
        const k = viewRef.current.k;
        setNodes((list) => list.map((n) => {
          const s = d.start.get(n.id);
          return s ? { ...n, x: Math.round(s.x + dx / k), y: Math.round(s.y + dy / k) } : n;
        }));
      }
    };
    const up = () => {
      const d = drag.current;
      drag.current = null;
      if (d?.kind === "node" && d.moved) setRev((r) => r + 1);
      canvas.current?.classList.remove("is-panning");
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
  }, []);

  function startNodeDrag(e: React.PointerEvent, n: MindNode) {
    if (e.button !== 0 || editing === n.id) return;
    e.stopPropagation();
    setSelected(n.id);
    // An open text field saves on blur (unmounting it would drop the text).
    if (editing) (document.activeElement as HTMLElement | null)?.blur();
    const ids = subtree(nodes, n.id);
    const start = new Map(nodes.filter((m) => ids.has(m.id)).map((m) => [m.id, { x: m.x, y: m.y }]));
    drag.current = { kind: "node", id: n.id, sx: e.clientX, sy: e.clientY, start, moved: false };
    canvas.current?.focus({ preventScroll: true });
  }

  function startPan(e: React.PointerEvent) {
    if (e.button !== 0) return;
    drag.current = { kind: "pan", sx: e.clientX, sy: e.clientY, start: view, moved: false };
    canvas.current?.classList.add("is-panning");
    if (editing) (document.activeElement as HTMLElement | null)?.blur();
  }

  /* ---------- editing ---------- */

  function add(parentId: string) {
    if (nodes.length >= MINDMAP_MAX_NODES) return setToast({ text: `Mindmapa môže mať najviac ${MINDMAP_MAX_NODES} uzlov.` });
    const parent = byId.get(parentId);
    if (!parent) return;
    let side: number;
    let siblings = nodes.filter((n) => n.parent === parentId);
    if (parent.parent === null) {
      const right = siblings.filter((n) => n.x >= parent.x).length;
      side = right <= siblings.length - right ? 1 : -1;
      siblings = siblings.filter((n) => (n.x >= parent.x ? 1 : -1) === side);
    } else side = parent.x >= root.x ? 1 : -1;
    const node: MindNode = {
      id: newId(),
      parent: parentId,
      text: parent.parent === null ? "Nová téma" : "Nový bod",
      x: parent.x + side * (parent.parent === null ? ROOT_GAP : GAP),
      y: siblings.length ? Math.max(...siblings.map((s) => s.y)) + ROW : parent.y,
      color: null,
    };
    change((list) => [...list, node]);
    setSelected(node.id);
    setEditing(node.id);
  }

  function remove(nodeId: string) {
    const n = byId.get(nodeId);
    if (!n || n.parent === null) return;
    const ids = subtree(nodes, nodeId);
    if (ids.size > 1 && !window.confirm(`Zmazať „${n.text}“ aj s ${ids.size - 1} ${ids.size - 1 === 1 ? "podbodom" : "podbodmi"}?`)) return;
    change((list) => list.filter((m) => !ids.has(m.id)));
    setSelected(n.parent);
    setEditing(null);
  }

  function rename(nodeId: string, text: string) {
    const clean = text.replace(/\s+/g, " ").trim().slice(0, MINDNODE_MAX_TEXT);
    setEditing(null);
    canvas.current?.focus({ preventScroll: true });
    if (!clean || byId.get(nodeId)?.text === clean) return;
    change((list) => list.map((m) => (m.id === nodeId ? { ...m, text: clean } : m)));
  }

  function recolor(color: string | null) {
    if (!sel || sel.parent === null) return;
    change((list) => list.map((m) => (m.id === sel.id ? { ...m, color } : m)));
  }

  async function makeTask() {
    if (!sel) return;
    const res = await taskFromNode(sel.text);
    setToast(res.ok ? { text: `Úloha „${sel.text}“ je na nástenke v stĺpci Na urobenie.`, link: true } : { text: res.error });
  }

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 6000);
    return () => clearTimeout(t);
  }, [toast]);

  function onKey(e: React.KeyboardEvent) {
    if (editing || (e.target as HTMLElement).closest("input, textarea, button, select")) return;
    if (!sel) return;
    const side = sel.x >= root.x ? 1 : -1;
    const siblings = nodes.filter((n) => n.parent === sel.parent && (sel.parent !== root.id || (n.x >= root.x ? 1 : -1) === side)).sort((a, b) => a.y - b.y);
    const children = nodes.filter((n) => n.parent === sel.id).sort((a, b) => Math.abs(a.y - sel.y) - Math.abs(b.y - sel.y));
    const go = (n?: MindNode) => n && setSelected(n.id);
    switch (e.key) {
      case "Tab":
        e.preventDefault();
        add(sel.id);
        break;
      case "Enter":
        e.preventDefault();
        add(sel.parent ?? sel.id);
        break;
      case "Delete":
      case "Backspace":
        e.preventDefault();
        remove(sel.id);
        break;
      case "F2":
      case " ":
        e.preventDefault();
        setEditing(sel.id);
        break;
      case "Escape":
        setSelected(null);
        break;
      case "ArrowUp":
      case "ArrowDown": {
        e.preventDefault();
        const i = siblings.findIndex((s) => s.id === sel.id);
        go(siblings[i + (e.key === "ArrowUp" ? -1 : 1)]);
        break;
      }
      case "ArrowLeft":
      case "ArrowRight": {
        e.preventDefault();
        const outward = (e.key === "ArrowRight" ? 1 : -1) === side;
        if (sel.parent === null) go(nodes.find((n) => n.parent === sel.id && (n.x >= root.x ? 1 : -1) === (e.key === "ArrowRight" ? 1 : -1)));
        else go(outward ? children[0] : byId.get(sel.parent));
        break;
      }
    }
  }

  const status =
    save.state === "saving" ? "Ukladám…"
    : save.state === "pending" ? "Neuložené zmeny…"
    : save.state === "error" ? `Neuložené: ${save.error}`
    : save.at ? `Uložené ${time(save.at)}` : "Uložené";

  return (
    <div className="mm">
      <header className="mm__head">
        <label className="mm__title">
          <span className="sr-only">Názov mindmapy</span>
          <input value={title} maxLength={120} onChange={(e) => { setTitle(e.target.value); setRev((r) => r + 1); }} />
        </label>
        <span className={`mm__save mm__save--${save.state}`} role="status">
          {save.state === "saved" && <Icon name="check" size={14} />}
          {status}
        </span>
      </header>

      <div className="mm__bar" role="toolbar" aria-label="Úpravy mindmapy">
        <button className="abtn abtn--small" disabled={!sel} onClick={() => sel && add(sel.id)} title="Tab"><Icon name="plus" />Podtéma</button>
        <button className="abtn abtn--small" disabled={!sel || sel.parent === null} onClick={() => sel?.parent && add(sel.parent)} title="Enter">Téma vedľa</button>
        <button className="abtn abtn--small" disabled={!sel} onClick={() => sel && setEditing(sel.id)} title="F2 alebo dvojklik"><Icon name="pen" />Upraviť</button>
        <span className="mm__colors" role="group" aria-label="Farba vetvy">
          {MIND_COLORS.map((c) => (
            <button key={c} className={`mm__swatch ${sel?.color === c ? "is-on" : ""}`} style={{ background: c }}
              disabled={!sel || sel.parent === null} onClick={() => recolor(c)} aria-label={`Farba ${c}`} title="Farba vetvy" />
          ))}
          <button className="mm__swatch mm__swatch--auto" disabled={!sel || sel.parent === null || !sel.color}
            onClick={() => recolor(null)} aria-label="Farba podľa vetvy" title="Farba podľa vetvy" />
        </span>
        <button className="abtn abtn--small" disabled={!sel} onClick={makeTask} title="Pridá uzol ako úlohu na nástenku"><Icon name="tasks" />Do úloh</button>
        <button className="abtn abtn--small abtn--ghost abtn--danger" disabled={!sel || sel.parent === null} onClick={() => sel && remove(sel.id)} title="Delete">
          <Icon name="trash" />Zmazať
        </button>
        <span className="mm__spacer" />
        <button className="abtn abtn--small abtn--ghost" onClick={() => { change(arrange); setTimeout(fit, 0); }} title="Usporiadať uzly do stromu">Usporiadať</button>
        <button className="abtn abtn--small abtn--ghost" onClick={() => zoom(1 / 1.2)} aria-label="Oddialiť" title="Oddialiť"><Icon name="minus" /></button>
        <span className="mm__zoom mono">{Math.round(view.k * 100)} %</span>
        <button className="abtn abtn--small abtn--ghost" onClick={() => zoom(1.2)} aria-label="Priblížiť" title="Priblížiť"><Icon name="plus" /></button>
        <button className="abtn abtn--small abtn--ghost" onClick={fit} aria-label="Zobraziť celú mapu" title="Zobraziť celú mapu"><Icon name="fit" /></button>
      </div>

      <div ref={canvas} className="mm__canvas" tabIndex={0} aria-label="Plocha mindmapy" onPointerDown={startPan} onKeyDown={onKey}>
        <div className="mm__world" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})` }}>
          <svg className="mm__edges" aria-hidden>
            {nodes.map((n) => {
              const p = n.parent ? byId.get(n.parent) : undefined;
              if (!p) return null;
              const mx = (p.x + n.x) / 2;
              const l = look.get(n.id)!;
              return (
                <path key={n.id} d={`M${p.x},${p.y} C${mx},${p.y} ${mx},${n.y} ${n.x},${n.y}`}
                  stroke={l.color} strokeWidth={l.depth === 1 ? 3 : 2} fill="none" strokeLinecap="round" opacity={0.7} />
              );
            })}
          </svg>
          {nodes.map((n) => {
            const l = look.get(n.id)!;
            return (
              <div key={n.id}
                className={`mm__node mm__node--d${Math.min(l.depth, 2)} ${n.id === selected ? "is-selected" : ""}`}
                style={{ left: n.x, top: n.y, "--c": l.color } as React.CSSProperties}
                onPointerDown={(e) => startNodeDrag(e, n)}
                onDoubleClick={(e) => { e.stopPropagation(); setSelected(n.id); setEditing(n.id); }}>
                {editing === n.id ? (
                  <NodeInput text={n.text} onDone={(t) => rename(n.id, t)} onCancel={() => { setEditing(null); canvas.current?.focus({ preventScroll: true }); }} />
                ) : (
                  <span>{n.text}</span>
                )}
              </div>
            );
          })}
        </div>
        {toast && (
          <p className="mm__toast" role="status">
            {toast.text} {toast.link && <Link className="link" href="/admin/tasks">Otvoriť úlohy</Link>}
          </p>
        )}
      </div>
      <p className="mm__help muted small">
        <kbd>Tab</kbd> podtéma · <kbd>Enter</kbd> téma vedľa · <kbd>F2</kbd> alebo dvojklik upraviť · <kbd>Delete</kbd> zmazať ·
        šípky prechádzajú uzlami · ťahaním presuniete uzol s jeho vetvou alebo celú plochu · koliesko myši približuje
      </p>
    </div>
  );
}

function NodeInput({ text, onDone, onCancel }: { text: string; onDone: (t: string) => void; onCancel: () => void }) {
  const [value, setValue] = useState(text);
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  const finish = (t: string | null) => {
    if (done.current) return;
    done.current = true;
    if (t === null) onCancel();
    else onDone(t);
  };
  return (
    <input ref={ref} className="mm__input" value={value} maxLength={MINDNODE_MAX_TEXT} size={Math.max(6, Math.min(32, value.length + 1))}
      aria-label="Text uzla"
      onChange={(e) => setValue(e.target.value)}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") { e.preventDefault(); finish(value); }
        if (e.key === "Escape") { e.preventDefault(); finish(null); }
        if (e.key === "Tab") { e.preventDefault(); finish(value); }
      }}
      onBlur={() => finish(value)} />
  );
}
