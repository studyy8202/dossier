// Holds open PDFs by id, so the page only passes ids around and undo is just an older id.
import type { PDFDocument } from "mupdf";
import * as E from "./engine";

type Entry = { pdf: E.Pdf; doc: PDFDocument };
export type Opened = { id: number; sizes: E.PageSize[] };

const entries = new Map<number, Entry>();
let nextId = 1;
const get = (id: number) => entries.get(id)!;

function add(bytes: Uint8Array, password?: string): Opened {
  const pdf = { bytes, password };
  const doc = E.open(pdf);
  const id = nextId++;
  entries.set(id, { pdf, doc });
  return { id, sizes: E.pageSizes(doc) };
}

let fonts: Promise<void> | null = null;
const needFonts = () =>
  (fonts ??= (async () => {
    // The worker file sits one folder below the site root, both in development and when built.
    const load = async (name: string) => {
      const res = await fetch(new URL(`../fonts/${name}.ttf`, self.location.href));
      if (!res.ok) throw new Error("Could not load the app's fonts. Reload the page and try again.");
      return new Uint8Array(await res.arrayBuffer());
    };
    const [sans, sansBold, serif, serifBold] = await Promise.all(["NotoSans-Regular", "NotoSans-Bold", "NotoSerif-Regular", "NotoSerif-Bold"].map(load));
    E.setFontFiles({ sans, sansBold, serif, serifBold });
  })().catch((e) => { fonts = null; throw e; }));

const api = {
  open: (bytes: Uint8Array, password?: string) => add(bytes, password),
  close: (id: number) => { entries.get(id)?.doc.destroy(); entries.delete(id); },
  bytes: (id: number) => get(id).pdf.bytes,
  render: (id: number, page: number, scale: number) => E.render(get(id).doc, page, scale),
  search: (id: number, query: E.Query, only?: number) => E.search(get(id).doc, query, only),
  lines: (id: number, page: number) => E.lines(get(id).doc, page),
  trim(id: number, pages: number[], top: number, bottom: number, shorten: boolean) {
    const { pdf, doc } = get(id);
    const areas = E.trimAreas(E.pageSizes(doc), pages, top, bottom);
    return add(E.removeAreas(pdf, areas, { black: false, shorten: shorten ? { top, bottom } : undefined }), pdf.password);
  },
  redact(id: number, areas: E.PageArea[]) {
    const { pdf } = get(id);
    return add(E.removeAreas(pdf, areas, { black: true }), pdf.password);
  },
  async stamp(id: number, items: E.Stamp[]) {
    await needFonts();
    const { pdf } = get(id);
    return add(E.stamp(pdf, items), pdf.password);
  },
  async replaceLine(id: number, page: number, line: E.Line, text: string) {
    await needFonts();
    const { pdf } = get(id);
    return add(E.replaceLine(pdf, page, line, text), pdf.password);
  },
  merge: (ids: number[]) => add(E.merge(ids.map((id) => get(id).pdf))),
  extract: (id: number, pages: number[]) => E.extract(get(id).pdf, pages),
};
export type Api = typeof api;

onmessage = async ({ data: { call, op, args } }) => {
  try {
    postMessage({ call, value: await (api[op as keyof Api] as (...a: unknown[]) => unknown)(...args) });
  } catch (e) {
    postMessage({ call, error: e instanceof Error ? e.message : String(e) });
  }
};
// Loading MuPDF is asynchronous, so messages sent before this line would be lost.
postMessage({ ready: true });
