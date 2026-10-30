import "@xyflow/react/dist/style.css";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  addEdge,
  Background,
  BackgroundVariant,
  type Connection,
  Controls,
  type Edge,
  Handle,
  MiniMap,
  type Node,
  type NodeProps,
  NodeResizer,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useEdgesState,
  useNodesState,
  useReactFlow,
} from "@xyflow/react";
import {
  AlarmClock,
  CirclePlay,
  Diamond,
  ExternalLink,
  Link2,
  Plus,
  Search,
  Square,
  StickyNote,
  Trash2,
  Type,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { toast } from "sonner";
import { MoneyText } from "@/components/money";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Card, EmptyState, Skeleton } from "@/components/ui/card";
import { ConfirmDialog, Dialog, DialogContent } from "@/components/ui/dialog";
import { Input } from "@/components/ui/form";
import { ApiError, api } from "@/lib/api";
import { errorMessage, useMe } from "@/lib/queries";
import { useTheme } from "@/lib/theme";
import { cn } from "@/lib/utils";

import { trl } from "@/lib/i18n";
import { dateLabel } from "@/lib/money";
// ------------------------------------------------------------------ document shape
interface DocNode {
  id: string;
  type: "sticky" | "text" | "shape" | "entity";
  position: { x: number; y: number };
  width?: number;
  height?: number;
  data: Record<string, string | undefined>;
}
interface DocEdge {
  id: string;
  source: string;
  target: string;
  label?: string;
}
interface BoardDoc {
  nodes: DocNode[];
  edges: DocEdge[];
}
interface BoardFull {
  id: string;
  title: string;
  version: number;
  doc: BoardDoc;
}
interface BoardRow {
  id: string;
  title: string;
  nodeCount: number;
  updatedAt: string;
}

const NOTE_COLORS: Record<string, { bg: string; label: string }> = {
  yellow: { bg: "#fdf1b8", label: "Yellow" },
  green: { bg: "#d5ecd4", label: "Green" },
  blue: { bg: "#d3e6f7", label: "Blue" },
  pink: { bg: "#f8d7e0", label: "Pink" },
  grey: { bg: "#e6e6e1", label: "Grey" },
};
const INK = "#1c1c19";

type BoardNode = Node<Record<string, string | undefined>>;

// ------------------------------------------------------------------ node components
function useEdit(id: string) {
  const { updateNodeData } = useReactFlow();
  return (patch: Record<string, string>) => updateNodeData(id, patch);
}

function Handles() {
  const cls = "!size-2.5 !border-border !bg-card";
  return (
    <>
      <Handle type="target" position={Position.Top} className={cls} />
      <Handle type="source" position={Position.Bottom} className={cls} />
      <Handle type="target" position={Position.Left} id="l" className={cls} />
      <Handle type="source" position={Position.Right} id="r" className={cls} />
    </>
  );
}

function StickyNodeView({ id, data, selected }: NodeProps<BoardNode>) {
  const edit = useEdit(id);
  const bg = NOTE_COLORS[data.color ?? "yellow"]?.bg ?? NOTE_COLORS.yellow?.bg;
  return (
    <div
      className="h-full w-full rounded-md p-2 shadow-card"
      style={{ background: bg, color: INK, minWidth: 140, minHeight: 100 }}
    >
      <NodeResizer isVisible={selected} minWidth={140} minHeight={100} />
      <Handles />
      <textarea
        aria-label={trl("Sticky note text")}
        className="nodrag nowheel size-full resize-none bg-transparent text-sm leading-snug outline-none placeholder:text-black/50"
        placeholder={trl("Write an idea")}
        value={data.text ?? ""}
        maxLength={1000}
        onChange={(e) => edit({ text: e.target.value })}
      />
    </div>
  );
}

function TextNodeView({ id, data, selected }: NodeProps<BoardNode>) {
  const edit = useEdit(id);
  return (
    <div className={cn("min-w-32 rounded-md px-1", selected && "ring-2 ring-ring")}>
      <Handles />
      <textarea
        aria-label={trl("Text")}
        rows={1}
        className="nodrag nowheel w-full resize-none bg-transparent text-lg font-semibold leading-snug text-foreground outline-none placeholder:text-muted-foreground"
        placeholder={trl("Heading")}
        value={data.text ?? ""}
        maxLength={400}
        onChange={(e) => edit({ text: e.target.value })}
      />
    </div>
  );
}

function ShapeNodeView({ id, data, selected }: NodeProps<BoardNode>) {
  const edit = useEdit(id);
  const shape = data.shape ?? "process";
  const base =
    "flex size-full items-center justify-center border-2 border-foreground/70 bg-card p-2 text-center";
  return (
    <div className="size-full" style={{ minWidth: 120, minHeight: 56 }}>
      <NodeResizer isVisible={selected} minWidth={120} minHeight={56} />
      <Handles />
      {shape === "decision" ? (
        <div className="relative size-full">
          <svg
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            className="absolute inset-0 size-full"
            aria-hidden="true"
          >
            <polygon
              points="50,2 98,50 50,98 2,50"
              className="fill-card stroke-foreground/70"
              strokeWidth="2"
              vectorEffect="non-scaling-stroke"
            />
          </svg>
          <div className="absolute inset-0 flex items-center justify-center px-8">
            <ShapeText value={data.label} onChange={(v) => edit({ label: v })} />
          </div>
        </div>
      ) : (
        <div className={cn(base, shape === "terminator" ? "rounded-full" : "rounded-md")}>
          <ShapeText value={data.label} onChange={(v) => edit({ label: v })} />
        </div>
      )}
    </div>
  );
}

function ShapeText({ value, onChange }: { value?: string; onChange: (v: string) => void }) {
  return (
    <textarea
      aria-label={trl("Shape text")}
      rows={2}
      className="nodrag nowheel w-full resize-none bg-transparent text-center text-sm leading-snug text-foreground outline-none placeholder:text-muted-foreground"
      placeholder={trl("Step")}
      value={value ?? ""}
      maxLength={200}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

function EntityNodeView({ data, selected }: NodeProps<BoardNode>) {
  const navigate = useNavigate();
  return (
    <div
      className={cn(
        "w-56 rounded-lg border border-border bg-card p-3 text-card-foreground shadow-card",
        selected && "ring-2 ring-ring",
      )}
    >
      <Handles />
      <p className="text-caption font-medium uppercase tracking-wide text-muted-foreground">
        {data.entityType ?? "item"}
      </p>
      <p className="mt-0.5 break-words text-sm font-semibold">{data.title}</p>
      {data.subtitle ? <p className="break-words text-xs text-muted-foreground">{data.subtitle}</p> : null}
      {data.amountMinor && data.currency ? (
        <p className="mt-1 text-sm">
          <MoneyText minor={data.amountMinor} currency={data.currency} />
          {/* a copy of the figure as it was, so it says when; open the record for the live one */}
          <span className="block text-xs text-muted-foreground">
            {data.amountOn ? `${trl("as of")} ${dateLabel(data.amountOn)}` : trl("as when added")}
          </span>
        </p>
      ) : null}
      {data.link ? (
        <button
          type="button"
          className="nodrag mt-2 inline-flex cursor-pointer items-center gap-1 text-xs font-medium text-primary-text underline-offset-2 hover:underline"
          onClick={() => navigate(data.link as string)}
        >
          Open <ExternalLink className="size-3" aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}

const NODE_TYPES = {
  sticky: StickyNodeView,
  text: TextNodeView,
  shape: ShapeNodeView,
  entity: EntityNodeView,
};

// ------------------------------------------------------------------ conversion
function toFlow(doc: BoardDoc): { nodes: BoardNode[]; edges: Edge[] } {
  return {
    nodes: doc.nodes.map((n) => ({
      id: n.id,
      type: n.type,
      position: n.position,
      data: n.data,
      ...(n.width ? { width: n.width } : {}),
      ...(n.height ? { height: n.height } : {}),
    })),
    edges: doc.edges.map((e) => ({
      id: e.id,
      source: e.source,
      target: e.target,
      label: e.label,
      markerEnd: { type: "arrowclosed" as const },
    })),
  };
}

function toDoc(nodes: BoardNode[], edges: Edge[]): BoardDoc {
  return {
    nodes: nodes.map((n) => {
      const width = n.width ?? n.measured?.width;
      const height = n.height ?? n.measured?.height;
      const data: Record<string, string> = {};
      for (const [k, v] of Object.entries(n.data)) if (typeof v === "string" && v !== "") data[k] = v;
      return {
        id: n.id,
        type: n.type as DocNode["type"],
        position: { x: Math.round(n.position.x), y: Math.round(n.position.y) },
        ...(width && (n.type === "sticky" || n.type === "shape") ? { width: Math.round(width) } : {}),
        ...(height && (n.type === "sticky" || n.type === "shape") ? { height: Math.round(height) } : {}),
        data,
      };
    }),
    edges: edges.map((e) => ({
      id: e.id,
      source: e.source,
      target: e.target,
      ...(typeof e.label === "string" && e.label ? { label: e.label } : {}),
    })),
  };
}

const uid = () => `n${Math.random().toString(36).slice(2, 10)}`;

// ------------------------------------------------------------------ canvas
function Canvas({ board, canEdit }: { board: BoardFull; canEdit: boolean }) {
  const qc = useQueryClient();
  const { resolved } = useTheme();
  const rf = useReactFlow();
  const initial = useMemo(() => toFlow(board.doc), [board.doc]);
  const [nodes, setNodes, onNodesChange] = useNodesState<BoardNode>(initial.nodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>(initial.edges);
  const [status, setStatus] = useState<"saved" | "saving" | "conflict" | "error">("saved");
  const [picking, setPicking] = useState(false);
  const version = useRef(board.version);
  const dirty = useRef(false);
  const first = useRef(true);

  // save shortly after the last change; viewers never save
  const save = useMutation({
    mutationFn: (doc: BoardDoc) =>
      api<{ version: number }>(`/api/boards/${board.id}`, {
        method: "PUT",
        body: { baseVersion: version.current, doc },
      }),
    onSuccess: (r) => {
      version.current = r.version;
      setStatus("saved");
      void qc.invalidateQueries({ queryKey: ["boards"] });
    },
    onError: (e) => setStatus(e instanceof ApiError && e.status === 409 ? "conflict" : "error"),
  });
  // biome-ignore lint/correctness/useExhaustiveDependencies: save.mutate is stable enough; debounce on content
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (!canEdit || status === "conflict") return;
    dirty.current = true;
    setStatus("saving");
    const t = setTimeout(() => {
      dirty.current = false;
      save.mutate(toDoc(nodes, edges));
    }, 1200);
    return () => clearTimeout(t);
  }, [nodes, edges, canEdit]);

  const onConnect = useCallback(
    (c: Connection) => setEdges((es) => addEdge({ ...c, markerEnd: { type: "arrowclosed" } }, es)),
    [setEdges],
  );

  /** Put a new item at the first free spot nearest the middle of what you are looking at. */
  function add(node: Omit<BoardNode, "id" | "position"> & { position?: { x: number; y: number } }) {
    const centre = rf.screenToFlowPosition({
      x: window.innerWidth / 2,
      y: window.innerHeight / 2,
    });
    const w = 230;
    const h = 130;
    const taken = (x: number, y: number) =>
      nodes.some((n) => Math.abs(n.position.x - x) < w * 0.9 && Math.abs(n.position.y - y) < h * 0.9);
    let spot = { x: centre.x - w / 2, y: centre.y - h / 2 };
    outer: for (let ring = 0; ring < 8; ring++) {
      for (let dy = -ring; dy <= ring; dy++) {
        for (let dx = -ring; dx <= ring; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
          const x = centre.x - w / 2 + dx * w;
          const y = centre.y - h / 2 + dy * h;
          if (!taken(x, y)) {
            spot = { x, y };
            break outer;
          }
        }
      }
    }
    setNodes((ns) => [
      ...ns.map((n) => ({ ...n, selected: false })),
      { ...node, id: uid(), position: node.position ?? spot, selected: true } as BoardNode,
    ]);
  }

  const selectedNodes = nodes.filter((n) => n.selected);
  const selectedEdges = edges.filter((e) => e.selected);
  const oneEdge = selectedEdges.length === 1 ? selectedEdges[0] : undefined;
  const oneSticky =
    selectedNodes.length === 1 && selectedNodes[0]?.type === "sticky" ? selectedNodes[0] : undefined;

  const remind = useMutation({
    mutationFn: (text: string) =>
      api("/api/reminders", {
        method: "POST",
        body: {
          title: text.slice(0, 140),
          dueOn: new Date(Date.now() + 86_400_000).toLocaleDateString("en-CA"),
          repeat: "none",
          shared: false,
        },
      }),
    onSuccess: () => {
      toast.success("Reminder set for tomorrow. Change the date in the bell.");
      void qc.invalidateQueries({ queryKey: ["reminders"] });
      void qc.invalidateQueries({ queryKey: ["notifications"] });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const tool = (label: string, Icon: typeof Square, onClick: () => void) => (
    <Button size="sm" variant="secondary" onClick={onClick} disabled={!canEdit}>
      <Icon aria-hidden="true" /> {label}
    </Button>
  );

  return (
    <div className="space-y-3">
      <div role="toolbar" aria-label={trl("Board tools")} className="flex flex-wrap items-center gap-2">
        <span className="flex items-center gap-1" role="group" aria-label={trl("Add a sticky note")}>
          {Object.entries(NOTE_COLORS).map(([key, c]) => (
            <button
              key={key}
              type="button"
              disabled={!canEdit}
              aria-label={`Add a ${c.label.toLowerCase()} sticky note`}
              title={`${c.label} sticky note`}
              onClick={() => add({ type: "sticky", data: { color: key, text: "" } })}
              className="flex size-8 cursor-pointer items-center justify-center rounded-md border border-border disabled:opacity-50"
              style={{ background: c.bg, color: INK }}
            >
              <StickyNote className="size-4" aria-hidden="true" />
            </button>
          ))}
        </span>
        {tool("Text", Type, () => add({ type: "text", data: { text: "" } }))}
        {tool("Step", Square, () =>
          add({ type: "shape", data: { shape: "process", label: "" }, width: 160, height: 64 }),
        )}
        {tool("Decision", Diamond, () =>
          add({ type: "shape", data: { shape: "decision", label: "" }, width: 180, height: 110 }),
        )}
        {tool("Start or end", CirclePlay, () =>
          add({ type: "shape", data: { shape: "terminator", label: "" }, width: 150, height: 56 }),
        )}
        {tool("From your data", Link2, () => setPicking(true))}
        <span className="ml-auto flex items-center gap-2">
          {oneSticky && (oneSticky.data.text ?? "").trim() ? (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => remind.mutate((oneSticky.data.text ?? "").trim())}
              loading={remind.isPending}
            >
              <AlarmClock aria-hidden="true" /> Make a reminder
            </Button>
          ) : null}
          {canEdit && (selectedNodes.length > 0 || selectedEdges.length > 0) ? (
            <Button
              size="sm"
              variant="ghost"
              aria-label={trl("Delete selected")}
              onClick={() => {
                const gone = new Set(selectedNodes.map((n) => n.id));
                setNodes((ns) => ns.filter((n) => !gone.has(n.id)));
                setEdges((es) => es.filter((e) => !e.selected && !gone.has(e.source) && !gone.has(e.target)));
              }}
            >
              <Trash2 aria-hidden="true" /> Delete
            </Button>
          ) : null}
          <span
            role="status"
            className={cn(
              "text-xs",
              status === "conflict" || status === "error"
                ? "font-medium text-danger"
                : "text-muted-foreground",
            )}
          >
            {!canEdit
              ? "View only"
              : status === "saving"
                ? "Saving..."
                : status === "conflict"
                  ? "Someone else changed this board. Reload to continue."
                  : status === "error"
                    ? "Could not save. Retrying on your next change."
                    : "All changes saved"}
          </span>
        </span>
      </div>

      {oneEdge && canEdit ? (
        <div className="flex max-w-md items-center gap-2">
          <label htmlFor="edge-label" className="shrink-0 text-sm text-muted-foreground">
            {trl("Label this line")}
          </label>
          <Input
            id="edge-label"
            value={typeof oneEdge.label === "string" ? oneEdge.label : ""}
            maxLength={200}
            placeholder={trl("for example: yes")}
            onChange={(e) =>
              setEdges((es) => es.map((x) => (x.id === oneEdge.id ? { ...x, label: e.target.value } : x)))
            }
          />
        </div>
      ) : null}

      <Card className="overflow-hidden" data-section="board-canvas">
        <div role="region" className="h-[calc(100dvh-20rem)] min-h-[26rem] w-full" aria-label={trl("Board canvas")}>
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={NODE_TYPES}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={onConnect}
            nodesDraggable={canEdit}
            nodesConnectable={canEdit}
            elementsSelectable
            deleteKeyCode={canEdit ? ["Backspace", "Delete"] : null}
            colorMode={resolved}
            defaultViewport={board.doc.nodes.length ? undefined : { x: 40, y: 40, zoom: 1 }}
            fitView={board.doc.nodes.length > 0}
            fitViewOptions={{ padding: 0.2, maxZoom: 1.2 }}
            minZoom={0.2}
            maxZoom={2}
            proOptions={{ hideAttribution: true }}
          >
            <Background variant={BackgroundVariant.Dots} gap={20} size={1.2} />
            <Controls showInteractive={false} />
            <MiniMap pannable zoomable className="!bg-card" />
          </ReactFlow>
        </div>
      </Card>

      <details className="rounded-lg border border-border bg-card p-3 text-sm">
        <summary className="cursor-pointer font-medium">{trl("Read this board as a list")}</summary>
        <BoardAsList nodes={nodes} edges={edges} />
      </details>

      <EntityPicker
        open={picking}
        onOpenChange={setPicking}
        onPick={(data) => {
          add({ type: "entity", data });
          setPicking(false);
        }}
      />
    </div>
  );
}

function nodeText(n: BoardNode): string {
  return n.data.text || n.data.label || n.data.title || "(empty)";
}

function BoardAsList({ nodes, edges }: { nodes: BoardNode[]; edges: Edge[] }) {
  if (nodes.length === 0) return <p className="mt-2 text-muted-foreground">{trl("The board is empty.")}</p>;
  const byId = new Map(nodes.map((n) => [n.id, n]));
  return (
    <div className="mt-2 space-y-3">
      <ul className="list-disc space-y-1 pl-5">
        {nodes.map((n) => (
          <li key={n.id}>
            <span className="text-muted-foreground">
              {n.type === "entity" ? n.data.entityType : n.type}:{" "}
            </span>
            {nodeText(n)}
          </li>
        ))}
      </ul>
      {edges.length > 0 ? (
        <>
          <p className="font-medium">{trl("Connections")}</p>
          <ul className="list-disc space-y-1 pl-5">
            {edges.map((e) => {
              const a = byId.get(e.source);
              const b = byId.get(e.target);
              return (
                <li key={e.id}>
                  {a ? nodeText(a) : "?"} {typeof e.label === "string" && e.label ? `(${e.label})` : ""} leads
                  to {b ? nodeText(b) : "?"}
                </li>
              );
            })}
          </ul>
        </>
      ) : null}
    </div>
  );
}

// ------------------------------------------------------------------ pick a record from the app
interface Hit {
  type: string;
  id: string;
  title: string;
  subtitle?: string;
  amountMinor?: string;
  currency?: string;
  link: string;
}

function EntityPicker({
  open,
  onOpenChange,
  onPick,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onPick: (data: Record<string, string>) => void;
}) {
  const [q, setQ] = useState("");
  const results = useQuery({
    queryKey: ["board-pick", q],
    queryFn: () => api<{ results: Hit[] }>("/api/search", { query: { q } }),
    enabled: open && q.trim().length >= 2,
  });
  useEffect(() => {
    if (!open) setQ("");
  }, [open]);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={trl("Add something from your data")}
        description={trl("Search an account, bill, goal, person, document or payee. It appears as a card that opens the real thing.")}
      >
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            autoFocus
            aria-label={trl("Search your data")}
            className="pl-9"
            placeholder={trl("Search by name")}
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        <ul className="mt-3 max-h-72 divide-y divide-border overflow-y-auto" aria-label={trl("Results")}>
          {(results.data?.results ?? []).map((h) => (
            <li key={`${h.type}:${h.id}`}>
              <button
                type="button"
                className="flex min-h-12 w-full cursor-pointer items-center justify-between gap-3 px-1 py-2 text-left hover:bg-accent"
                onClick={() =>
                  onPick({
                    entityType: h.type,
                    entityId: h.id,
                    title: h.title.slice(0, 200),
                    ...(h.subtitle ? { subtitle: h.subtitle.slice(0, 200) } : {}),
                    ...(h.amountMinor && h.currency
                      ? { amountMinor: h.amountMinor, currency: h.currency, amountOn: new Date().toLocaleDateString("en-CA") }
                      : {}),
                    link: h.link,
                  })
                }
              >
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">{h.title}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {h.type}
                    {h.subtitle ? ` · ${h.subtitle}` : ""}
                  </span>
                </span>
                <Plus className="size-4 shrink-0" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
        {q.trim().length >= 2 && results.data && results.data.results.length === 0 ? (
          <p className="py-4 text-center text-sm text-muted-foreground">{trl("Nothing matches that.")}</p>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

// ------------------------------------------------------------------ page
export function BoardPage() {
  const qc = useQueryClient();
  const me = useMe();
  const canEdit = me.data?.user.role !== "viewer";
  const list = useQuery({
    queryKey: ["boards"],
    queryFn: () => api<{ boards: BoardRow[] }>("/api/boards"),
  });
  const [activeId, setActiveId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const boards = list.data?.boards ?? [];
  const current = activeId ?? boards[0]?.id ?? null;

  const board = useQuery({
    queryKey: ["board", current],
    queryFn: () => api<BoardFull>(`/api/boards/${current}`),
    enabled: !!current,
    // the canvas owns the document while it is open; do not refetch under it
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 0,
  });

  const create = useMutation({
    mutationFn: (title: string) => api<{ id: string }>("/api/boards", { method: "POST", body: { title } }),
    onSuccess: async (r) => {
      setNewTitle("");
      await qc.invalidateQueries({ queryKey: ["boards"] });
      setActiveId(r.id);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api(`/api/boards/${id}`, { method: "DELETE" }),
    onSuccess: async () => {
      setDeleting(false);
      setActiveId(null);
      await qc.invalidateQueries({ queryKey: ["boards"] });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  return (
    <>
      <PageHeader
        title={trl("Board")}
        description={trl("Think on a canvas: sticky notes, flowcharts and cards that open your real accounts, bills and goals.")}
      />
      {list.isPending ? (
        <Skeleton className="h-96" />
      ) : boards.length === 0 ? (
        <Card>
          <EmptyState
            icon={<StickyNote />}
            title={trl("Start your first board")}
            description={trl("Use a board to plan a purchase, map how money should flow, or collect ideas before they become budgets and goals.")}
            action={
              canEdit ? (
                <Button
                  variant="primary"
                  loading={create.isPending}
                  onClick={() => create.mutate("My first board")}
                >
                  <Plus aria-hidden="true" /> Create a board
                </Button>
              ) : undefined
            }
          />
        </Card>
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <div role="tablist" aria-label={trl("Boards")} className="flex max-w-full flex-wrap gap-1">
              {boards.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  role="tab"
                  aria-selected={b.id === current}
                  onClick={() => setActiveId(b.id)}
                  className={cn(
                    "min-h-9 cursor-pointer rounded-md border px-3 text-sm font-medium",
                    b.id === current
                      ? "border-primary bg-primary-soft text-primary-text"
                      : "border-border hover:bg-accent",
                  )}
                >
                  {b.title}
                </button>
              ))}
            </div>
            {canEdit ? (
              <form
                className="ml-auto flex items-center gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  create.mutate(newTitle.trim() || "Untitled board");
                }}
              >
                <label className="sr-only" htmlFor="new-board">
                  {trl("New board name")}
                </label>
                <Input
                  id="new-board"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder={trl("New board name")}
                  className="w-44"
                  maxLength={120}
                />
                <Button type="submit" variant="secondary" loading={create.isPending}>
                  <Plus aria-hidden="true" /> New
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={trl("Delete this board")}
                  onClick={() => setDeleting(true)}
                >
                  <Trash2 />
                </Button>
              </form>
            ) : null}
          </div>
          {board.isPending || !board.data ? (
            <Skeleton className="h-[28rem]" />
          ) : (
            <ReactFlowProvider key={board.data.id}>
              <Canvas board={board.data} canEdit={canEdit} />
            </ReactFlowProvider>
          )}
        </>
      )}
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={trl("Delete this board?")}
        description={trl("Everything on it is removed. This cannot be undone.")}
        confirmLabel="Delete board"
        loading={remove.isPending}
        onConfirm={() => current && remove.mutate(current)}
      />
    </>
  );
}
