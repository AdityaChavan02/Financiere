import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { useLocation } from "react-router";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/form";
import { api } from "@/lib/api";
import { dateLabel } from "@/lib/money";

import { trl } from "@/lib/i18n";
/** The version shown in the form. The desktop build and the web build share the number printed in Settings. */
const APP_VERSION = "0.2.5";
const MAX = 2000;
const MAX_SHOT = 1024 * 1024;

const KINDS = [
  ["question", "A question"],
  ["suggestion", "A suggestion"],
  ["improvement", "Something to improve"],
  ["error", "Something went wrong"],
] as const;
type Kind = (typeof KINDS)[number][0];

interface Saved {
  id: string;
  kind: Kind;
  message: string;
  status: "waiting" | "sent";
  createdAt: string;
  hasScreenshot: boolean;
  via: "form" | "warren";
}

const toBase64 = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1] ?? "");
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });

/**
 * Write to us from inside the product. There is no outside address to send to yet, so a message is saved on this
 * computer and plainly marked "waiting to send"; nothing leaves the computer. It can be saved as a file to send by hand.
 */
export function FeedbackForm() {
  const qc = useQueryClient();
  const here = useLocation();
  const [kind, setKind] = useState<Kind>("suggestion");
  const [message, setMessage] = useState("");
  const [withContext, setWithContext] = useState(false);
  const [shot, setShot] = useState<File | null>(null);
  const [problem, setProblem] = useState("");
  const [done, setDone] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  // refetched while open, so a message Warren saves after a confirm shows up without closing the window
  const list = useQuery({ queryKey: ["feedback"], queryFn: () => api<{ messages: Saved[] }>("/api/feedback"), refetchInterval: 3000 });
  const save = useMutation({
    mutationFn: async () => {
      const screenshot = shot ? { base64: await toBase64(shot) } : undefined;
      return api("/api/feedback", {
        method: "POST",
        body: {
          kind,
          message,
          // the screen and the version go only when the person ticked the box
          ...(withContext ? { screen: here.pathname, appVersion: APP_VERSION } : {}),
          ...(screenshot ? { screenshot } : {}),
        },
      });
    },
    onSuccess: () => {
      setMessage("");
      setShot(null);
      setProblem("");
      setDone(true);
      void qc.invalidateQueries({ queryKey: ["feedback"] });
    },
    onError: (e) => setProblem(e instanceof Error ? e.message : "That could not be saved. Please try again."),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api(`/api/feedback/${id}`, { method: "DELETE" }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["feedback"] }),
  });

  function pickShot(f: File | undefined) {
    setProblem("");
    if (!f) return setShot(null);
    if (!["image/png", "image/jpeg"].includes(f.type)) return setProblem("Choose a PNG or JPEG picture.");
    if (f.size > MAX_SHOT) return setProblem("The picture must be 1 MB or smaller.");
    setShot(f);
  }
  function saveAsFile() {
    const text = (list.data?.messages ?? [])
      .map((m) => `${dateLabel(m.createdAt.slice(0, 10))} · ${m.kind}\n${m.message}\n`)
      .join("\n---\n\n");
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "financiere-messages.txt";
    a.click();
    URL.revokeObjectURL(url);
  }

  const messages = list.data?.messages ?? [];
  return (
    <div className="space-y-4">
      <div>
        <p className="text-xs font-medium uppercase tracking-wide text-primary-text">{trl("Write to us")}</p>
        <h2 className="mt-2 text-xl font-semibold">{trl("Tell us what you think")}</h2>
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
          A question, an idea, or something that did not work. There is no place to send it yet, so it is saved on this
          computer and marked <b>{trl("Waiting to send")}</b>. Nothing leaves your computer, and nothing is sent unless you press
          send once that is possible. You can also ask Warren: say “I want to suggest something”.
        </p>
      </div>

      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          setDone(false);
          if (message.trim() === "") return setProblem("Write a few words first.");
          save.mutate();
        }}
      >
        <label className="grid gap-1 text-sm font-medium">
          What is it about?
          <select
            className="min-h-10 rounded-md border border-input bg-background px-2 text-sm font-normal"
            value={kind}
            onChange={(e) => setKind(e.target.value as Kind)}
          >
            {KINDS.map(([v, label]) => (
              <option key={v} value={v}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <div className="grid gap-1">
          <label htmlFor="feedback-message" className="text-sm font-medium">
            {trl("Your message")}
          </label>
          <Textarea
            id="feedback-message"
            value={message}
            maxLength={MAX}
            rows={5}
            onChange={(e) => setMessage(e.target.value)}
            aria-describedby="feedback-count"
          />
          <span id="feedback-count" className="text-xs text-muted-foreground">
            {message.length} of {MAX} characters
          </span>
        </div>
        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-0.5 size-4 accent-[var(--brand)]"
            checked={withContext}
            onChange={(e) => setWithContext(e.target.checked)}
          />
          <span>
            Include the app version ({APP_VERSION}) and the screen I am on. No money or account details are included.
          </span>
        </label>
        <div className="text-sm">
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg"
            className="sr-only"
            aria-label={trl("Attach a screenshot")}
            onChange={(e) => pickShot(e.currentTarget.files?.[0])}
          />
          <Button type="button" variant="secondary" onClick={() => fileRef.current?.click()}>
            {shot ? "Choose a different picture" : "Attach a screenshot (optional)"}
          </Button>
          {shot ? (
            <span className="ml-2 text-xs text-muted-foreground">
              {shot.name} ·{" "}
              <button type="button" className="underline" onClick={() => setShot(null)}>
                {trl("remove")}
              </button>
            </span>
          ) : null}
          <p className="mt-1 text-xs text-muted-foreground">
            {trl("A screenshot can show your balances. Look at it before you attach it; it stays on this computer, sealed.")}
          </p>
        </div>
        {problem ? (
          <p role="alert" className="text-sm text-danger">
            {problem}
          </p>
        ) : null}
        {done ? (
          <p role="status" className="rounded-lg bg-success-soft p-3 text-sm text-success">
            {trl("Saved on this computer. It is marked Waiting to send; nothing has left your computer.")}
          </p>
        ) : null}
        <Button type="submit" variant="primary" disabled={save.isPending}>
          {save.isPending ? "Saving…" : "Save message"}
        </Button>
      </form>

      <section aria-label={trl("Your messages")}>
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold">{trl("Your messages")}</h3>
          {messages.length ? (
            <Button variant="ghost" size="sm" onClick={saveAsFile}>
              {trl("Save all as a file")}
            </Button>
          ) : null}
        </div>
        {messages.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">{trl("Nothing yet.")}</p>
        ) : (
          <ul className="mt-2 space-y-2">
            {messages.map((m) => (
              <li key={m.id} className="rounded-lg border border-border p-3 text-sm">
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <span>{dateLabel(m.createdAt.slice(0, 10))}</span>
                  <span>· {KINDS.find((k) => k[0] === m.kind)?.[1]}</span>
                  {m.via === "warren" ? <span>{trl("· written with Warren")}</span> : null}
                  {m.hasScreenshot ? <span>{trl("· picture attached")}</span> : null}
                  <span className="rounded-full bg-warning-soft px-2 py-0.5 text-warning">
                    {m.status === "waiting" ? "Waiting to send" : "Sent"}
                  </span>
                  {m.status === "waiting" ? (
                    <button
                      type="button"
                      className="ml-auto underline underline-offset-2"
                      onClick={() => remove.mutate(m.id)}
                    >
                      {trl("Take back")}
                    </button>
                  ) : null}
                </div>
                {/* plain text only: React escapes it, and nothing here is ever treated as markup */}
                <p className="mt-1 whitespace-pre-wrap break-words">{m.message}</p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
