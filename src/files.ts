import { h, toast } from "./dom";
import { pdf, type Opened } from "./pdf";

export type OpenFile = Opened & { name: string };

/** A file on disk the app may write back to. Only some browsers give one; without it, saving means a new file. */
export type Target = {
  handle: FileSystemFileHandle;
  /** The file's time stamp when we last read or wrote it, to notice changes made elsewhere. */
  seen: number;
  /** True once the person agreed to replace this file, or made it with "Save as". */
  agreed: boolean;
};
export type Picked = { file: File; handle?: FileSystemFileHandle };

const PDF_TYPE = [{ description: "PDF", accept: { "application/pdf": [".pdf"] } }];

export async function pickFiles(): Promise<Picked[]> {
  const picker = (window as any).showOpenFilePicker;
  if (picker) {
    try {
      const handles: FileSystemFileHandle[] = await picker({ multiple: true, types: PDF_TYPE });
      return await Promise.all(handles.map(async (handle) => ({ file: await handle.getFile(), handle })));
    } catch (e) {
      if ((e as Error).name === "AbortError") return [];
      // blocked here: fall back to the plain file input
    }
  }
  return new Promise((resolve) => {
    const input = h("input", { type: "file", accept: "application/pdf,.pdf", multiple: true });
    input.onchange = () => resolve([...(input.files ?? [])].map((file) => ({ file })));
    input.oncancel = () => resolve([]);
    input.click();
  });
}

/** Must be called during the drop event itself; the browser empties the list right after. */
export function droppedFiles(data: DataTransfer): Promise<Picked[]> {
  return Promise.all([...data.items].filter((item) => item.kind === "file").map(async (item) => {
    const file = item.getAsFile()!;
    const handle = await (item as any).getAsFileSystemHandle?.().catch(() => null);
    return { file, handle: handle?.kind === "file" ? handle : undefined };
  }));
}

/** Opens a file, asking for its password if needed. Returns null when the person cancels. */
export async function openFile(file: File): Promise<OpenFile | null> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let password: string | undefined;
  for (;;) {
    try {
      return { ...(await pdf.open(bytes, password)), name: file.name };
    } catch (e) {
      const code = (e as Error).message;
      if (code !== "NEEDS_PASSWORD" && code !== "WRONG_PASSWORD") throw e;
      const answer = await askPassword(file.name, code === "WRONG_PASSWORD");
      if (answer === null) return null;
      password = answer;
    }
  }
}

function askPassword(name: string, wrong: boolean): Promise<string | null> {
  return new Promise((resolve) => {
    const input = h("input", { type: "password", autocomplete: "off", required: true, autofocus: true, "aria-label": "Password" });
    let value: string | null = null;
    const dialog = h("dialog.slip", {},
      h("form", { method: "dialog", onsubmit: () => { value = input.value; } },
        h("h2", {}, "Locked file"),
        h("p", {}, wrong ? "That password did not work. Try again." : `${name} needs a password.`),
        input,
        h("div.row", {}, h("button.primary", {}, "Unlock"), h("button", { type: "button", onclick: () => dialog.close() }, "Cancel"))));
    dialog.onclose = () => { dialog.remove(); resolve(value); };
    document.body.append(dialog);
    dialog.showModal();
  });
}

async function write(handle: FileSystemFileHandle, bytes: Uint8Array) {
  // The browser writes to a temporary copy and swaps it in on close, so a failure leaves the old file whole.
  const out = await handle.createWritable();
  try {
    await out.write(bytes as BufferSource);
    await out.close();
  } catch (e) {
    await out.abort().catch(() => {});
    throw e;
  }
}

/** Saves under a new name. Returns the new file, "downloaded" where the browser cannot give one, or null when cancelled. */
export async function saveFile(name: string, load: () => Promise<Uint8Array>): Promise<Target | "downloaded" | null> {
  const picker = (window as any).showSaveFilePicker;
  if (picker) {
    let handle: FileSystemFileHandle | null;
    try {
      // Must run before any await, while the click still counts as permission.
      handle = await picker({ suggestedName: name, types: PDF_TYPE });
    } catch (e) {
      if ((e as Error).name === "AbortError") return null;
      handle = null; // blocked here: fall back to a download
    }
    if (handle) {
      await write(handle, await load());
      toast(`Saved ${handle.name}`);
      return { handle, seen: (await handle.getFile()).lastModified, agreed: true };
    }
  }
  const url = URL.createObjectURL(new Blob([(await load()) as BlobPart], { type: "application/pdf" }));
  h("a", { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  toast(`Saved ${name} to your downloads`);
  return "downloaded";
}

/** Replaces the file on disk. Returns false when the person says no. */
export async function overwrite(target: Target, load: () => Promise<Uint8Array>): Promise<boolean> {
  const { handle } = target;
  // First, while the click still counts as permission.
  const allowed = await (handle as any).requestPermission({ mode: "readwrite" });
  if (allowed !== "granted") throw new Error(`The browser did not allow changes to ${handle.name}. Use "Save as" instead.`);
  let onDisk: number;
  try {
    onDisk = (await handle.getFile()).lastModified;
  } catch {
    throw new Error(`${handle.name} was moved or deleted. Use "Save as" instead.`);
  }
  if (onDisk !== target.seen) {
    if (!confirm(`${handle.name} was changed somewhere else after you opened it. Replace it and lose those changes?`)) return false;
  } else if (!target.agreed && !confirm(`Replace ${handle.name} with your edited version? The old version cannot be recovered after you close it here.`)) return false;
  await write(handle, await load());
  target.seen = (await handle.getFile()).lastModified;
  target.agreed = true;
  return true;
}

export const suffixed = (name: string, suffix: string) => `${name.replace(/\.pdf$/i, "").replace(new RegExp(`-${suffix}$`), "")}-${suffix}.pdf`;
