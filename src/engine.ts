// Every PDF operation, as plain functions on bytes. Runs in the worker and in Node tests.
// All coordinates are page space as displayed: points, origin top-left, y down, rotation applied.
import * as mupdf from "mupdf";
import type { Matrix, Rect } from "mupdf";

export type { Rect };
export type Pdf = { bytes: Uint8Array; password?: string };
/** `text` is a narrower strip for deleting letters, so a match in a tight table keeps the rows around it. */
export type Box = { rect: Rect; text?: Rect };
export type PageArea = { page: number; boxes: Box[] };
export type PageSize = { width: number; height: number };
export type Line = {
  text: string; rect: Rect; origin: [number, number]; dir: [number, number];
  size: number; color: number[]; font: FontStyle;
};
export type FontStyle = { family: "sans" | "serif" | "mono"; bold: boolean; italic: boolean };
export type Stamp =
  | { kind: "text"; page: number; x: number; y: number; dir?: [number, number]; size: number; color: number[]; text: string; font: FontStyle }
  | { kind: "ink"; page: number; strokes: [number, number][][]; width: number; color: number[] };

/** Fonts that cover characters the built-in PDF fonts lack, e.g. Vietnamese. */
export type FontFiles = Record<"sans" | "sansBold" | "serif" | "serifBold", Uint8Array>;
let fontFiles: FontFiles | null = null;
export function setFontFiles(files: FontFiles) { fontFiles = files; }

export function open({ bytes, password }: Pdf): mupdf.PDFDocument {
  let doc: mupdf.PDFDocument | null;
  try {
    doc = mupdf.Document.openDocument(bytes, "application/pdf").asPDF();
  } catch {
    throw new Error("This file is not a readable PDF.");
  }
  if (!doc) throw new Error("This file is not a readable PDF.");
  if (doc.needsPassword() && !doc.authenticatePassword(password ?? ""))
    throw new Error(password ? "WRONG_PASSWORD" : "NEEDS_PASSWORD");
  if (doc.countPages() < 1) throw new Error("This PDF has no pages.");
  return doc;
}

// The buffer is a view of WASM memory, so it must be copied out.
// Never "incremental": that leaves the removed content in the file.
const save = (doc: mupdf.PDFDocument) => doc.saveToBuffer("garbage=deduplicate,compress").asUint8Array().slice();

export function pageSizes(doc: mupdf.PDFDocument): PageSize[] {
  return Array.from({ length: doc.countPages() }, (_, i) => {
    const [x0, y0, x1, y1] = doc.loadPage(i).getBounds();
    return { width: x1 - x0, height: y1 - y0 };
  });
}

export function render(doc: mupdf.PDFDocument, index: number, scale: number) {
  const pix = doc.loadPage(index).toPixmap(mupdf.Matrix.scale(scale, scale), mupdf.ColorSpace.DeviceRGB, true);
  const out = { width: pix.getWidth(), height: pix.getHeight(), pixels: new Uint8ClampedArray(pix.getPixels()) };
  pix.destroy();
  return out;
}

const overlaps = (a: Rect, b: Rect) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
const FAR = 5000;

/** Bands above `top` and below `bottom`, reaching past the page edge to catch content an earlier crop only hid. */
export function trimAreas(sizes: PageSize[], pages: number[], top: number, bottom: number): PageArea[] {
  return pages.map((page) => {
    const { width, height } = sizes[page];
    const boxes: Box[] = [];
    if (top > 0) boxes.push({ rect: [-FAR, -FAR, width + FAR, top] });
    if (bottom > 0) boxes.push({ rect: [-FAR, height - bottom, width + FAR, height + FAR] });
    return { page, boxes };
  });
}

/** Deletes everything inside the areas, scrubs hidden copies, and refuses to return a file that still has text there. */
export function removeAreas(pdf: Pdf, areas: PageArea[], opts: { black: boolean; shorten?: { top: number; bottom: number } }): Uint8Array {
  const doc = open(pdf);
  const checks: { page: number; rects: Rect[] }[] = [];
  for (const { page: index, boxes } of areas) {
    if (!boxes.length) continue;
    const page = doc.loadPage(index);
    const letters = boxes.map((b) => b.text ?? b.rect);
    const hit = (r: Rect) => letters.some((a) => overlaps(a, r));

    for (const link of page.getLinks()) if (hit(link.getBounds())) page.deleteLink(link);
    for (const w of [...page.getWidgets()]) {
      if (!hit(w.getBounds())) continue;
      // The value can sit on a parent field shared with other pages.
      for (let f = w.getObject(); f.isDictionary(); f = f.get("Parent")) for (const k of ["V", "DV", "RV"]) f.delete(k);
      page.deleteAnnotation(w);
    }
    for (const a of [...page.getAnnotations()]) if (hit(a.getBounds())) page.deleteAnnotation(a);

    const { REDACT_IMAGE_NONE, REDACT_IMAGE_PIXELS, REDACT_LINE_ART_NONE, REDACT_LINE_ART_REMOVE_IF_TOUCHED, REDACT_TEXT_NONE, REDACT_TEXT_REMOVE } = mupdf.PDFPage;
    for (const r of letters) page.createAnnotation("Redact").setRect(r);
    page.applyRedactions(false, REDACT_IMAGE_NONE, REDACT_LINE_ART_NONE, REDACT_TEXT_REMOVE);
    for (const { rect } of boxes) page.createAnnotation("Redact").setRect(rect);
    page.applyRedactions(opts.black, REDACT_IMAGE_PIXELS, REDACT_LINE_ART_REMOVE_IF_TOUCHED, REDACT_TEXT_NONE);
    stripHiddenText(page.getObject());

    // Page space moves when the page is shortened; PDF user space does not.
    const toUser = mupdf.Matrix.invert(page.getTransform());
    checks.push({ page: index, rects: letters.map((r) => mupdf.Rect.transform(r, toUser)) });

    if (opts.shorten) {
      const [x0, y0, x1, y1] = page.getBounds();
      const box: Rect = [x0, y0 + opts.shorten.top, x1, y1 - opts.shorten.bottom];
      if (box[3] - box[1] < 10) throw new Error("Nothing would be left of the page. Move the lines apart.");
      const user = mupdf.Rect.transform(box, toUser);
      const obj = page.getObject();
      for (const k of ["MediaBox", "CropBox"]) obj.put(k, user);
      for (const k of ["BleedBox", "TrimBox", "ArtBox"]) obj.delete(k);
    }
  }
  scrub(doc);
  const out = save(doc);

  const saved = open({ bytes: out, password: pdf.password });
  for (const { page: index, rects } of checks) {
    const page = saved.loadPage(index);
    const toPage = page.getTransform();
    const areasNow = rects.map((r) => mupdf.Rect.transform(r, toPage));
    page.toStructuredText("clip=no").walk({
      onChar(c, _o, _f, _s, q) {
        const x = (q[0] + q[2] + q[4] + q[6]) / 4, y = (q[1] + q[3] + q[5] + q[7]) / 4;
        if (c.trim() && areasNow.some((r) => x > r[0] && x < r[2] && y > r[1] && y < r[3]))
          throw new Error(`Some text on page ${index + 1} could not be removed, so nothing was saved.`);
      },
    });
  }
  return out;
}

/** MuPDF deletes the letters but keeps /ActualText and /Alt, which repeat them for copy-paste and screen readers. */
function stripHiddenText(page: mupdf.PDFObject) {
  const seen = new Set<number>();
  const stream = (o: mupdf.PDFObject) => {
    if (!o.isStream()) return;
    const before = latin1(o.readStream().asUint8Array());
    const after = stripMarkedProperties(before);
    if (after !== before) o.writeStream(Uint8Array.from(after, (c) => c.charCodeAt(0)));
  };
  const resources = (res: mupdf.PDFObject) => {
    if (!res.isDictionary()) return;
    const props = res.get("Properties");
    if (props.isDictionary()) props.forEach((p) => { if (p.isDictionary()) for (const k of ["ActualText", "Alt", "E"]) p.delete(k); });
    for (const kind of ["XObject", "Pattern"]) {
      const dict = res.get(kind);
      if (!dict.isDictionary()) continue;
      dict.forEach((x) => {
        if (!x.isStream() || x.get("Subtype").toString() === "/Image" || seen.has(x.asIndirect())) return;
        seen.add(x.asIndirect());
        stream(x);
        resources(x.get("Resources"));
      });
    }
  };
  const contents = page.get("Contents");
  if (contents.isArray()) contents.forEach(stream);
  else stream(contents);
  resources(page.getInheritable("Resources"));
}

function latin1(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 8192) out += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return out;
}

/** Empties each `<<...>>` that belongs to a BDC or DP operator. */
export function stripMarkedProperties(s: string): string {
  let out = "", copied = 0;
  for (let i = s.indexOf("<<"); i >= 0; i = s.indexOf("<<", i)) {
    let depth = 0, j = i;
    while (j < s.length) {
      const two = s.substr(j, 2);
      if (two === "<<") { depth++; j += 2; }
      else if (two === ">>") { depth--; j += 2; if (!depth) break; }
      else if (s[j] === "<") j = (s.indexOf(">", j) + 1) || s.length; // hex string
      else if (s[j] === "(") {
        let parens = 0;
        do {
          if (s[j] === "\\") j++;
          else if (s[j] === "(") parens++;
          else if (s[j] === ")") parens--;
          j++;
        } while (parens && j < s.length);
      } else j++;
    }
    if (!depth && /^\s*(BDC|DP)(?![A-Za-z])/.test(s.substr(j, 20))) {
      out += s.slice(copied, i) + "<<>>";
      copied = i = j;
    } else i += 2;
  }
  return out + s.slice(copied);
}

/** Removes places outside the page that can repeat a name or account number. */
function scrub(doc: mupdf.PDFDocument) {
  const trailer = doc.getTrailer();
  trailer.delete("Info");
  const root = trailer.get("Root");
  for (const k of ["Metadata", "Outlines", "PieceInfo", "AF", "StructTreeRoot", "MarkInfo", "OpenAction", "AA"]) root.delete(k);
  const names = root.get("Names");
  if (names.isDictionary()) for (const k of ["EmbeddedFiles", "JavaScript"]) names.delete(k);
  const form = root.get("AcroForm");
  if (form.isDictionary()) form.delete("XFA");
  for (let i = 0; i < doc.countPages(); i++) {
    const page = doc.loadPage(i);
    for (const a of [...page.getAnnotations()]) if (a.getType() === "FileAttachment") page.deleteAnnotation(a);
    for (const k of ["Thumb", "Metadata", "PieceInfo", "AF"]) page.getObject().delete(k);
  }
}

/** The middle strip of a line. Any touched letter goes, while overlapping lines above and below stay. */
function middle([x0, y0, x1, y1]: Rect, across: boolean): Rect {
  const dx = across ? 0 : (x1 - x0) * 0.35, dy = across ? (y1 - y0) * 0.35 : 0;
  return [x0 + dx, y0 + dy, x1 - dx, y1 - dy];
}

export type Query = { find: "text" | "email" | "number"; text: string; matchCase: boolean; wholeWord: boolean };
/** One hit. It has several boxes when it runs over a line end. `context` is the row it sits in. */
export type Match = { page: number; boxes: Box[]; context: string };

const PATTERNS = {
  email: "[\\w.+-]+@[\\w-]+(\\.[\\w-]+)+",
  number: "\\+?\\(?(\\d[ ()-]{0,2}){6,}\\d", // 7 or more digits: phones, accounts, cards, dates such as 2026-01-31
};

export function search(doc: mupdf.PDFDocument, { find, text, matchCase, wholeWord }: Query, only?: number): Match[] {
  const needle = text.trim();
  if (find === "text" && !needle) return [];
  let pattern = find === "text" ? needle : PATTERNS[find];
  let options = matchCase && find === "text" ? "exact" : "ignore-case";
  if (find !== "text") options = "regexp,ignore-case,keep-lines"; // or neighbouring table columns read as one number
  else if (wholeWord) {
    // \b only knows plain letters. Beside others, such as "ê", leave it out: an extra match is safer than a missed one.
    const edge = (c: string) => (/\w/.test(c) ? "\\b" : "");
    pattern = edge(needle[0]) + needle.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&").replace(/\s+/g, "\\s+") + edge(needle.at(-1)!);
    options = matchCase ? "regexp" : "regexp,ignore-case";
  }
  const out: Match[] = [];
  const pages = only === undefined ? Array.from({ length: doc.countPages() }, (_, i) => i) : [only];
  for (const page of pages) {
    const hits = doc.loadPage(page).search(pattern, options);
    if (!hits.length) continue;
    // MuPDF stops at 500 per page; never let the rest look redacted.
    if (hits.flat().length >= 500) throw new Error(`Too many matches on page ${page + 1}. Search for something longer.`);
    const all = lines(doc, page);
    for (const quads of hits) {
      const boxes = quads.map((q): Box => {
        const xs = [q[0], q[2], q[4], q[6]], ys = [q[1], q[3], q[5], q[7]];
        const rect: Rect = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
        return { rect, text: middle(rect, Math.abs(q[2] - q[0]) >= Math.abs(q[3] - q[1])) };
      });
      const y = (boxes[0].rect[1] + boxes[0].rect[3]) / 2;
      const context = all.filter((l) => l.rect[1] < y && l.rect[3] > y).sort((a, b) => a.rect[0] - b.rect[0]).map((l) => l.text.trim()).join(" ");
      out.push({ page, boxes, context });
    }
  }
  return out;
}

export function merge(pdfs: Pdf[]): Uint8Array {
  const out = new mupdf.PDFDocument();
  for (const pdf of pdfs) {
    const src = open(pdf);
    // Form fields and comments do not survive a page copy on their own; make them page content.
    src.bake();
    const map = out.newGraftMap();
    for (let i = 0; i < src.countPages(); i++) map.graftPage(-1, src, i);
  }
  return save(out);
}

export function extract(pdf: Pdf, pages: number[]): Uint8Array {
  const doc = open(pdf);
  doc.rearrangePages(pages);
  return save(doc);
}

export function lines(doc: mupdf.PDFDocument, index: number): Line[] {
  const out: Line[] = [];
  let line: Line | null = null;
  doc.loadPage(index).toStructuredText("").walk({
    beginLine(rect, _wmode, dir) {
      line = { text: "", rect: [...rect], origin: [0, 0], dir: [dir[0], dir[1]], size: 0, color: [0], font: { family: "sans", bold: false, italic: false } };
    },
    onChar(c, origin, font, size, _q, color) {
      if (!line) return;
      if (!line.text) {
        const name = font.getName();
        line.origin = [origin[0], origin[1]];
        line.size = size;
        line.color = [...color];
        line.font = {
          family: font.isMono() || /courier|mono/i.test(name) ? "mono" : font.isSerif() || /times|serif|georgia|roman/i.test(name.replace(/sans.?serif/i, "")) ? "serif" : "sans",
          bold: font.isBold() || /bold/i.test(name),
          italic: font.isItalic() || /italic|oblique/i.test(name),
        };
      }
      line.text += c;
    },
    endLine() {
      if (line?.text.trim()) out.push(line);
      line = null;
    },
  });
  return out;
}

export function replaceLine(pdf: Pdf, index: number, line: Line, text: string): Uint8Array {
  const doc = open(pdf);
  const page = doc.loadPage(index);
  page.createAnnotation("Redact").setRect(middle(line.rect, Math.abs(line.dir[0]) >= Math.abs(line.dir[1])));
  page.applyRedactions(false, mupdf.PDFPage.REDACT_IMAGE_NONE, mupdf.PDFPage.REDACT_LINE_ART_NONE, mupdf.PDFPage.REDACT_TEXT_REMOVE);
  stripHiddenText(page.getObject());
  if (text.trim())
    draw(doc, [{ kind: "text", page: index, x: line.origin[0], y: line.origin[1], dir: line.dir, size: line.size, color: line.color, text, font: line.font }]);
  return save(doc);
}

export function stamp(pdf: Pdf, items: Stamp[]): Uint8Array {
  const doc = open(pdf);
  draw(doc, items);
  return save(doc);
}

const num = (n: number) => n.toFixed(4);
const colorOp = (c: number[], stroke: boolean) =>
  `${c.map(num).join(" ")} ${{ 1: stroke ? "G" : "g", 3: stroke ? "RG" : "rg", 4: stroke ? "K" : "k" }[c.length] ?? (stroke ? "G" : "g")}`;

function draw(doc: mupdf.PDFDocument, items: Stamp[]) {
  const fonts = new Map<string, { font: mupdf.Font; ref: mupdf.PDFObject }>();
  for (const index of new Set(items.map((i) => i.page))) {
    const page = doc.loadPage(index);
    const toUser = mupdf.Matrix.invert(page.getTransform());
    const used: Record<string, mupdf.PDFObject> = {};
    let ops = "";
    for (const item of items.filter((i) => i.page === index)) {
      if (item.kind === "ink") {
        ops += `q ${toUser.map(num).join(" ")} cm 1 J 1 j ${num(item.width)} w ${colorOp(item.color, true)}\n`;
        for (const s of item.strokes) {
          if (!s.length) continue;
          const pts = s.length === 1 ? [s[0], s[0]] : s; // a tap draws a dot
          ops += pts.map(([x, y], i) => `${num(x)} ${num(y)} ${i ? "l" : "m"}`).join(" ") + " S\n";
        }
        ops += "Q\n";
        continue;
      }
      const [dx, dy] = item.dir ?? [1, 0];
      item.text.normalize("NFC").split("\n").forEach((text, row) => {
        if (!text) return;
        const key = pickFont(text, item.font);
        if (!fonts.has(key)) {
          const font = loadFont(key);
          fonts.set(key, { font, ref: doc.addFont(font) });
        }
        const { font, ref } = fonts.get(key)!;
        const name = `Edit${[...fonts.keys()].indexOf(key)}_${ref.asIndirect()}`;
        used[name] = ref;
        const hex = [...text].map((c) => font.encodeCharacter(c.codePointAt(0)!).toString(16).padStart(4, "0")).join("");
        const drop = row * item.size * 1.25;
        const local: Matrix = [item.size * dx, item.size * dy, item.size * dy, -item.size * dx, item.x - dy * drop, item.y + dx * drop];
        ops += `q BT ${colorOp(item.color, false)} /${name} 1 Tf ${mupdf.Matrix.concat(local, toUser).map(num).join(" ")} Tm <${hex}> Tj ET Q\n`;
      });
    }
    append(doc, page.getObject(), ops, used);
  }
  doc.subsetFonts();
}

/** Adds drawing commands on top of a page without touching resources other pages may share. */
function append(doc: mupdf.PDFDocument, page: mupdf.PDFObject, ops: string, fonts: Record<string, mupdf.PDFObject>) {
  const contents = doc.newArray();
  contents.push(doc.addStream("q\n", {}));
  const old = page.get("Contents");
  if (old.isArray()) old.forEach((o) => { contents.push(o); });
  else if (!old.isNull()) contents.push(old);
  contents.push(doc.addStream(`\nQ\n${ops}`, {}));
  page.put("Contents", contents);

  const copy = (src: mupdf.PDFObject) => {
    const d = doc.newDictionary();
    if (src.isDictionary()) src.forEach((v, k) => { d.put(k, v); });
    return d;
  };
  const resources = copy(page.getInheritable("Resources"));
  const fontDict = copy(resources.get("Font"));
  for (const [name, ref] of Object.entries(fonts)) fontDict.put(name, ref);
  resources.put("Font", fontDict);
  page.put("Resources", resources);
}

function loadFont(key: string): mupdf.Font {
  return key in (fontFiles ?? {}) ? new mupdf.Font(key, fontFiles![key as keyof FontFiles]) : new mupdf.Font(key);
}

function pickFont(text: string, { family, bold, italic }: FontStyle): string {
  const slant = family === "serif" ? "Italic" : "Oblique";
  const style = (bold ? "Bold" : "") + (italic ? slant : "");
  const base = { sans: "Helvetica", serif: "Times", mono: "Courier" }[family];
  const builtin = style ? `${base}-${style}` : family === "serif" ? "Times-Roman" : base;
  const wide = `${family === "serif" ? "serif" : "sans"}${bold ? "Bold" : ""}`;
  let missing = "";
  for (const key of fontFiles ? [builtin, wide] : [builtin]) {
    const font = loadFont(key);
    missing = [...text].find((c) => !font.encodeCharacter(c.codePointAt(0)!)) ?? "";
    if (!missing) return key;
  }
  throw new Error(`The character "${missing}" is not in the app's fonts.`);
}
