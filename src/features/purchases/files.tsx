"use client";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Message } from "@/components/ui/message";
import { MAX_FILE, type StoredFile } from "@/lib/purchases/types";
import { uploadFile } from "@/server/actions/purchases";

/** Phone photos are far larger than needed to read a bill, so they are made smaller before sending. */
async function shrink(file: File): Promise<File> {
  if (!file.type.startsWith("image/") || file.size < 700_000) return file;
  try {
    const img = await createImageBitmap(file);
    const scale = Math.min(1, 2200 / Math.max(img.width, img.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(img.width * scale);
    canvas.height = Math.round(img.height * scale);
    canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", 0.85));
    return blob && blob.size < file.size ? new File([blob], `${file.name.replace(/\.\w+$/, "")}.jpg`, { type: "image/jpeg" }) : file;
  } catch { return file; } // the server checks the real type and explains
}

export function UploadButton({ label, onDone }: { label: string; onDone: (f: StoredFile) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const send = async (list: FileList | null) => {
    setError("");
    setBusy(true);
    for (const raw of [...(list ?? [])].slice(0, 10)) {
      const file = await shrink(raw);
      if (file.size > MAX_FILE) { setError("The file must be smaller than 4 MB. Scan it in black and white, or take a photo instead."); break; }
      const form = new FormData();
      form.set("file", file);
      const r = await uploadFile(form).catch(() => ({ ok: false as const, error: "No connection. Please try again." }));
      if (!r.ok) { setError(r.error); break; }
      onDone(r.data!);
    }
    setBusy(false);
    if (input.current) input.current.value = "";
  };
  return (
    <div className="space-y-2">
      <input ref={input} type="file" multiple accept="application/pdf,image/jpeg,image/png" aria-label={label} className="sr-only" tabIndex={-1} disabled={busy} onChange={(e) => void send(e.target.files)} />
      <Button variant="secondary" disabled={busy} onClick={() => input.current?.click()} className="w-full">{busy ? "Uploading..." : label}</Button>
      {error && <Message tone="error">{error}</Message>}
    </div>
  );
}

export function FileView({ files, className = "h-[70vh]" }: { files: StoredFile[]; className?: string }) {
  const [at, setAt] = useState(0);
  const f = files[Math.min(at, files.length - 1)];
  if (!f) return null;
  const url = `/files/attachments/${f.id}`;
  return (
    <div className="space-y-2">
      {files.length > 1 && <div className="flex flex-wrap gap-2">{files.map((x, i) => <button key={x.id} type="button" onClick={() => setAt(i)} aria-pressed={x === f} className={`min-h-9 rounded-md border px-3 text-sm ${x === f ? "border-brand font-semibold" : "border-line"}`}>{i + 1}</button>)}</div>}
      {f.type === "application/pdf" ? <iframe key={f.id} src={url} title={f.name} className={`${className} w-full rounded-md border border-line bg-paper`} />
        // eslint-disable-next-line @next/next/no-img-element -- private file, served after an access check
        : <div className={`${className} overflow-auto rounded-md border border-line bg-paper`}><img src={url} alt={f.name} className="w-full" /></div>}
      <p className="text-sm break-all"><a href={url} target="_blank" rel="noopener" className="text-brand underline">Open {f.name}</a></p>
    </div>
  );
}
