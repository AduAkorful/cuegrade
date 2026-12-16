/** Receipts, listening copies and the recordings folder, kept in this browser only. */
import { AppError } from "@/domain/errors";
import { Receipt, type TrackNo } from "@/domain/schemas";
import type { ProbedAudio } from "@/proof/mapping";
import { extract } from "./browser";

interface Row {
  id: string;
  createdAt: string;
  receipt: Receipt;
  tracks: Partial<Record<TrackNo, Blob>>;
}
const KEEP = 12; // older evidence is dropped, oldest first, unless a saved check points at it
let opening: Promise<IDBDatabase> | null = null;
const db = () =>
  (opening ??= new Promise<IDBDatabase>((res, rej) => {
    const r = indexedDB.open("cuegrade", 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore("receipts", { keyPath: "id" });
      r.result.createObjectStore("handles");
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => {
      opening = null;
      rej(
        new AppError(
          "STORAGE",
          "This browser isn't letting Cuegrade keep the recording. Private windows often block it.",
        ),
      );
    };
  }));
const run = async <T>(
  store: "receipts" | "handles",
  mode: IDBTransactionMode,
  f: (s: IDBObjectStore) => IDBRequest<T>,
): Promise<T> => {
  const d = await db();
  return new Promise<T>((res, rej) => {
    const tx = d.transaction(store, mode),
      q = f(tx.objectStore(store));
    tx.oncomplete = () => res(q.result);
    tx.onerror = tx.onabort = () =>
      rej(
        new AppError(
          "STORAGE",
          "There isn't room in this browser to keep the recording. Delete old checks, then try again.",
          true,
        ),
      );
  });
};
export const evidenceUrl = (id: string, t: TrackNo) => `evidence:${id}/${t}`;
const urls = new Map<string, string>();
/** Turns a stored track into something an audio element can play. Ordinary URLs pass through. */
export async function playable(url: string): Promise<string> {
  const m = /^evidence:([0-9a-f-]{36})\/([1-6])$/.exec(url);
  if (!m) return url;
  const had = urls.get(url);
  if (had) return had;
  const b = (await run<Row | undefined>("receipts", "readonly", (s) => s.get(m[1]!)))?.tracks[
    Number(m[2]) as TrackNo
  ];
  if (!b) throw new AppError("NOT_FOUND", "That audio isn't in this browser any more.");
  const u = URL.createObjectURL(b);
  urls.set(url, u);
  return u;
}
const forget = (id: string) => {
  for (const [k, u] of urls)
    if (k.startsWith(`evidence:${id}/`)) {
      URL.revokeObjectURL(u);
      urls.delete(k);
    }
};
/** IDs that must survive the clean-up, such as the receipts behind saved checks. */
export const pinned: { ids: () => string[] } = { ids: () => [] };
export async function save(r: Receipt, file: Blob, streams: ProbedAudio[]): Promise<Receipt> {
  const tracks: Row["tracks"] = {},
    assets = [];
  for (const a of r.assets) {
    const m = r.mappings.find((x) => x.obsTrack === a.track)!;
    tracks[a.track] = (
      await extract(
        file,
        streams.find((s) => s.streamIndex === m.streamIndex)!,
      )
    ).blob;
    assets.push({ ...a, url: evidenceUrl(r.id, a.track) });
  }
  const receipt = Receipt.parse({ ...r, assets });
  await run("receipts", "readwrite", (s) =>
    s.put({ id: r.id, createdAt: r.createdAt, receipt, tracks } satisfies Row),
  );
  const keep = new Set([r.id, ...pinned.ids()]),
    all = await run<Row[]>("receipts", "readonly", (s) => s.getAll());
  for (const x of all.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(KEEP))
    if (!keep.has(x.id)) await remove(x.id);
  return receipt;
}
export const remove = async (id: string) => {
  forget(id);
  await run("receipts", "readwrite", (s) => s.delete(id));
};
export const clear = async () => {
  for (const [, u] of urls) URL.revokeObjectURL(u);
  urls.clear();
  await run("receipts", "readwrite", (s) => s.clear());
  await run("handles", "readwrite", (s) => s.clear());
};

// ── The OBS recordings folder ────────────────────────────────────────────────
type Dir = FileSystemDirectoryHandle & {
  queryPermission?(o: { mode: "read" }): Promise<PermissionState>;
  requestPermission?(o: { mode: "read" }): Promise<PermissionState>;
};
declare global {
  interface Window {
    showDirectoryPicker?(o: {
      id: string;
      mode: "read";
      startIn?: string;
    }): Promise<FileSystemDirectoryHandle>;
  }
}
export const canPickFolder = () => typeof window !== "undefined" && !!window.showDirectoryPicker;
const folder = () =>
  run<Dir | undefined>("handles", "readonly", (s) => s.get("recordings")).catch(() => undefined);
export const folderState = async (): Promise<{ name: string; ready: boolean } | null> => {
  const h = await folder();
  return h ? { name: h.name, ready: (await h.queryPermission?.({ mode: "read" })) === "granted" } : null;
};
/** Must run inside a click, because the browser shows its own question. */
export async function pickFolder(): Promise<{ name: string; ready: boolean } | null> {
  const old = await folder();
  if (
    old &&
    (await old.queryPermission?.({ mode: "read" })) === "prompt" &&
    (await old.requestPermission?.({ mode: "read" })) === "granted"
  )
    return { name: old.name, ready: true };
  let h: FileSystemDirectoryHandle;
  try {
    h = await window.showDirectoryPicker!({ id: "cuegrade-recordings", mode: "read", startIn: "videos" });
  } catch {
    return null;
  } // closed without choosing
  await run("handles", "readwrite", (s) => s.put(h, "recordings"));
  return { name: h.name, ready: true };
}
export const forgetFolder = () => run("handles", "readwrite", (s) => s.delete("recordings"));
/** Finds a recording by the path OBS reported, only inside the folder the person chose. */
export async function fromFolder(path: string, root: string | null): Promise<(() => Promise<File>) | null> {
  const h = await folder();
  if (!h || (await h.queryPermission?.({ mode: "read" })) !== "granted") return null;
  const parts = (p: string) => p.split(/[\\/]+/).filter(Boolean),
    all = parts(path),
    base = parts(root ?? ""),
    tail = root && base.every((x, i) => x === all[i]) ? all.slice(base.length) : all.slice(-1);
  for (const route of [tail, all.slice(-1)])
    try {
      let d: FileSystemDirectoryHandle = h;
      for (const p of route.slice(0, -1)) d = await d.getDirectoryHandle(p);
      const f = await d.getFileHandle(route.at(-1)!);
      return () => f.getFile();
    } catch {
      /* not there */
    }
  return null;
}
