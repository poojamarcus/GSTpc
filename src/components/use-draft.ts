"use client";
import { useEffect, useRef, useState } from "react";
import type { ActionResult } from "@/server/action";

const clock = () => new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" }).format(new Date());

/** A draft that saves itself two seconds after the last change, one save at a time and in order. */
export function useDraft<V extends { id: string; version: string }, R extends { id: string; version: string }>({ initial, send, path, onSaved }: {
  initial: V; send: (values: V) => Promise<ActionResult<R>>; path: (id: string) => string; onSaved?: (r: R) => void }) {
  const [v, setV] = useState(initial);
  const [saved, setSaved] = useState(initial);
  const [status, setStatus] = useState<{ tone: "ok" | "error" | "info"; text: string } | null>(null);
  const [server, setServer] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const key = useRef({ id: initial.id, version: initial.version });
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const dirty = v !== saved;

  const set = (change: Partial<V>) => { setServer({}); setV((o) => ({ ...o, ...change })); };
  const save = (values: V): Promise<boolean> => {
    const run = async () => {
      const res = await send({ ...values, ...key.current }).catch(() => ({ ok: false as const, error: "No connection. Keep this page open; your entries are still here.", fields: undefined }));
      if (!res.ok) { setServer(res.fields ?? {}); setStatus({ tone: "error", text: res.error }); return false; }
      const first = !key.current.id;
      key.current = { id: res.data!.id, version: res.data!.version };
      onSaved?.(res.data!);
      setSaved(values);
      setStatus({ tone: "ok", text: `Draft saved at ${clock()}` });
      if (first) window.history.replaceState(null, "", path(res.data!.id));
      return true;
    };
    const next = queue.current.then(run);
    queue.current = next;
    return next;
  };
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  return {
    v, set, setV, save, dirty, busy, setBusy, status, setStatus, server,
    /** The id and version last saved. Read it only in event handlers. */
    key, settled: () => queue.current,
    /** Leaves the page without the "unsaved changes" question. */
    leave: (to: string) => { setSaved(v); setTimeout(() => window.location.assign(to), 0); },
  };
}
export function useAutosave({ v, dirty, busy, save }: { v: unknown; dirty: boolean; busy: boolean; save: () => unknown }, valid: boolean) {
  useEffect(() => {
    if (!dirty || !valid || busy) return;
    const t = setTimeout(save, 2000);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- save only uses refs and setters
  }, [v, dirty, valid, busy]);
}
