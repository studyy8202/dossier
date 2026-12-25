import { readFileSync } from "node:fs";
import * as mupdf from "mupdf";
import { beforeAll, describe, expect, test } from "vitest";
import * as E from "../src/engine";

const has = (text: string, s: string) => ({ secret: s, found: text.includes(s) });
import { parseRanges } from "../src/ranges";
import { dump, pageText, statement } from "./fixture";

const HEADER = 100, FOOTER = 50;
const SECRETS = ["SECRET", "99887766", "Hidden Street"];

beforeAll(() => {
  const f = (n: string) => new Uint8Array(readFileSync(`public/fonts/${n}.ttf`));
  E.setFontFiles({ sans: f("NotoSans-Regular"), sansBold: f("NotoSans-Bold"), serif: f("NotoSerif-Regular"), serifBold: f("NotoSerif-Bold") });
});

function trim(bytes: Uint8Array, pages: number[], shorten: boolean, password?: string) {
  const sizes = E.pageSizes(E.open({ bytes, password }));
  return E.removeAreas({ bytes, password }, E.trimAreas(sizes, pages, HEADER, FOOTER), { black: false, shorten: shorten ? { top: HEADER, bottom: FOOTER } : undefined });
}

describe("trim", () => {
  test("the fixture really contains the secrets", () => {
    const all = dump(statement());
    for (const s of ["SECRETNAME", "99887766", "Hidden Street", "ACTUALSECRET", "NOTESECRET", "FIELDSECRET", "XMPSECRET", "TITLESECRET", "ATTACHSECRET", "OUTLINESECRET", "REF-555"]) expect(has(all, s)).toEqual({ secret: s, found: true });
  });

  test.each([false, true])("deletes header and footer from the whole file (shorten: %s)", (shorten) => {
    const out = trim(statement(), [0, 1, 2], shorten);
    const all = dump(out);
    for (const s of [...SECRETS, "REF-555"]) expect(has(all, s)).toEqual({ secret: s, found: false });
    for (let p = 0; p < 3; p++) {
      expect(pageText(out, p)).toContain(`Transactions page ${p + 1}`);
      expect(pageText(out, p)).toContain("Coffee shop 12");
    }
    expect(E.pageSizes(E.open({ bytes: out }))[0]).toEqual({ width: 595, height: shorten ? 842 - HEADER - FOOTER : 842 });
  });

  test("first page only leaves a shared header on the others", () => {
    const out = trim(statement(), [0], false);
    expect(pageText(out, 0)).not.toContain("SECRETNAME");
    expect(pageText(out, 1)).toContain("SECRETNAME");
  });

  test.each([90, 180, 270] as const)("uses the page as displayed when rotated %s", (rotate) => {
    const src = statement({ rotate, pages: 1 });
    const { width, height } = E.pageSizes(E.open({ bytes: src }))[0];
    expect([width, height]).toEqual(rotate === 180 ? [595, 842] : [842, 595]);
    const before = E.lines(E.open({ bytes: src }), 0).filter((l) => l.text !== "ACTUALSECRET"); // hidden copies go everywhere on the page
    const cut = height / 2;
    const out = E.removeAreas({ bytes: src }, E.trimAreas([{ width, height }], [0], cut, 0), { black: false, shorten: { top: cut, bottom: 0 } });
    expect(E.pageSizes(E.open({ bytes: out }))[0]).toEqual({ width, height: height - cut });
    const after = pageText(out).replace(/\s/g, "");
    for (const l of before) {
      const flat = l.text.replace(/\s/g, "");
      if (l.rect[1] > cut + 2) expect(after).toContain(flat);
      if (l.rect[3] < cut - 2 && !before.some((o) => o.rect[3] > cut - 2 && o.text.includes(l.text))) expect(after).not.toContain(flat);
    }
  });

  test("removes content that an earlier crop only hid", () => {
    const doc = E.open({ bytes: statement() });
    for (let i = 0; i < 3; i++) doc.loadPage(i).setPageBox("CropBox", [0, 150, 595, 842]);
    const cropped = doc.saveToBuffer("garbage").asUint8Array().slice();
    expect(has(dump(cropped), "SECRETNAME").found).toBe(true);
    expect(pageText(cropped)).toContain("SECRETNAME"); // the engine's own check must see hidden text too
    const out = E.removeAreas({ bytes: cropped }, E.trimAreas(E.pageSizes(E.open({ bytes: cropped })), [0, 1, 2], 5, 0), { black: false });
    expect(has(dump(out), "SECRETNAME").found).toBe(false);
    expect(pageText(out)).toContain("Transactions page 1");
  });

  test("a locked file stays locked", () => {
    const src = statement({ password: "pw" });
    expect(() => E.open({ bytes: src })).toThrow("NEEDS_PASSWORD");
    expect(() => E.open({ bytes: src, password: "no" })).toThrow("WRONG_PASSWORD");
    const out = trim(src, [0, 1, 2], true, "pw");
    expect(() => E.open({ bytes: out })).toThrow("NEEDS_PASSWORD");
    expect(has(dump(out, "pw"), "SECRET").found).toBe(false);
  });
});

test("hidden text properties are emptied, whatever they contain", () => {
  expect(E.stripMarkedProperties("/S <</ActualText (a\\)>>b(c)) /K <</X 1>>>> BDC (<<keep>>) Tj EMC /P <</Alt <41>>>DP <</A 1>> x"))
    .toBe("/S <<>> BDC (<<keep>>) Tj EMC /P <<>>DP <</A 1>> x");
});

describe("redact", () => {
  test("erases image pixels under the box and nothing else", () => {
    const doc = new mupdf.PDFDocument();
    const pix = new mupdf.Pixmap(mupdf.ColorSpace.DeviceRGB, [0, 0, 100, 100], false);
    pix.clear(200);
    const Im = doc.addImage(new mupdf.Image(pix));
    doc.insertPage(-1, doc.addPage([0, 0, 100, 100], 0, { XObject: { Im } }, "q 100 0 0 100 0 0 cm /Im Do Q"));
    const src = doc.saveToBuffer("").asUint8Array().slice();
    const out = E.removeAreas({ bytes: src }, [{ page: 0, boxes: [{ rect: [0, 0, 100, 30] }] }], { black: true });
    // Read the stored image itself, not the page with a box drawn over it.
    const saved = E.open({ bytes: out });
    let image: mupdf.Pixmap | undefined;
    saved.loadPage(0).toStructuredText("preserve-images").walk({ onImageBlock: (_b, _t, i) => { image = i.toPixmap(); } });
    const px = image!.getPixels(), n = image!.getNumberOfComponents(), stride = image!.getStride();
    expect(px[10 * stride + 50 * n]).not.toBe(200);
    expect(px[80 * stride + 50 * n]).toBe(200);
  });

  test("removes outlined (vector) logos", () => {
    const doc = new mupdf.PDFDocument();
    doc.insertPage(-1, doc.addPage([0, 0, 200, 200], 0, {}, "1 0 0 rg 20 150 m 77.77 150 l 60 190 l f 0 0 1 rg 20 20 33.33 30 re f"));
    const out = E.removeAreas({ bytes: doc.saveToBuffer("").asUint8Array().slice() }, [{ page: 0, boxes: [{ rect: [0, 0, 200, 30] }] }], { black: false });
    expect(has(dump(out), "77.77").found).toBe(false);
    expect(has(dump(out), "33.33").found).toBe(true);
  });

  test("search marks every match and removal keeps neighbours", () => {
    const src = statement();
    const found = E.search(E.open({ bytes: src }), { find: "text", text: "coffee shop 5", matchCase: false, wholeWord: false });
    expect(found.map((f) => f.page)).toEqual([0, 1, 2]);
    const out = E.removeAreas({ bytes: src }, found, { black: true });
    expect(pageText(out)).not.toContain("Coffee shop 5");
    expect(pageText(out)).toContain("Coffee shop 4");
    expect(pageText(out)).toContain("Coffee shop 6");
    expect(pageText(out)).toContain("-5.50");
  });

  test("search options narrow the matches", () => {
    const texts = ["Ann paid Anna at ann@test.example", "Call +1 (555) 010-0199 or 0000-1234-5678", "Total 1234.50", "L\u00ea L\u00ca (a.b)"];
    const bytes = E.stamp({ bytes: statement({ pages: 2 }) }, texts.map((text, i) => ({ kind: "text", page: 1, x: 40, y: 400 + i * 30, size: 12, color: [0], text, font: { family: "sans", bold: false, italic: false } })));
    const doc = E.open({ bytes });
    const count = (q: Partial<E.Query>, only?: number) => E.search(doc, { find: "text", text: "", matchCase: false, wholeWord: false, ...q }, only).length;
    expect(count({ text: "ann" })).toBe(3);
    expect(count({ text: "Ann", matchCase: true })).toBe(2);
    expect(count({ text: "ann", wholeWord: true })).toBe(2);
    expect(count({ text: "Ann", matchCase: true, wholeWord: true })).toBe(1);
    expect(count({ text: "ann" }, 0)).toBe(0);
    expect(count({ text: "l\u00ea" })).toBe(2);
    expect(count({ text: "l\u00ea", wholeWord: true })).toBe(2);
    expect(count({ text: "(a.b)", wholeWord: true })).toBe(1);
    const row = E.stamp({ bytes: statement({ pages: 1 }) }, [[300, "-26.50"], [400, "10786.50"]].map(([x, text]) => ({ kind: "text", page: 0, x: x as number, y: 500, size: 10, color: [0], text: text as string, font: { family: "sans", bold: false, italic: false } })));
    expect(E.search(E.open({ bytes: row }), { find: "number", text: "", matchCase: false, wholeWord: false })).toHaveLength(1); // the account number, not the two columns
    expect(count({ find: "email" })).toBe(1);
    expect(E.search(doc, { find: "number", text: "", matchCase: false, wholeWord: false }, 1).map((m) => m.context)).toContain(texts[1]);
    expect(count({ find: "number" }, 1)).toBe(3); // two on the "Call" line, and the account number in the header
  });
});

describe("merge and split", () => {
  test("merge keeps order, and form values as page content", () => {
    const out = E.merge([{ bytes: statement({ pages: 2 }) }, { bytes: statement({ pages: 1, password: "pw" }), password: "pw" }]);
    expect([0, 1, 2].map((p) => /Transactions page (\d)/.exec(pageText(out, p))![1])).toEqual(["1", "2", "1"]);
  });

  test("a split part does not carry the other pages", () => {
    const src = statement();
    expect(parseRanges("1-2, 3", 3)).toEqual([[0, 1], [2]]);
    const out = E.extract({ bytes: src }, [2]);
    expect(pageText(out)).toContain("Transactions page 3");
    const all = dump(out);
    for (const s of ["Transactions page 1", "FIELDSECRET", "NOTESECRET"]) expect(has(all, s)).toEqual({ secret: s, found: false });
  });

  test.each(["0", "2-1", "4", "a", "1-"])("rejects range %s", (r) => { expect(() => parseRanges(r, 3)).toThrow(); });
});

describe("text", () => {
  test.each([0, 90, 180, 270] as const)("replaces one line in place, page rotated %s", (rotate) => {
    const src = statement({ rotate, pages: 1 });
    const line = E.lines(E.open({ bytes: src }), 0).find((l) => l.text === "Coffee shop 5")!;
    const out = E.replaceLine({ bytes: src }, 0, line, "Trà sữa Đà Nẵng ế ộ");
    const now = E.lines(E.open({ bytes: out }), 0);
    const added = now.find((l) => l.text.normalize("NFC") === "Trà sữa Đà Nẵng ế ộ")!;
    expect(added.origin[0]).toBeCloseTo(line.origin[0], 1);
    expect(added.origin[1]).toBeCloseTo(line.origin[1], 1);
    expect(added.size).toBeCloseTo(line.size, 1);
    const texts = now.map((l) => l.text);
    expect(texts).not.toContain("Coffee shop 5");
    for (const t of ["Coffee shop 4", "Coffee shop 6", "-5.50"]) expect(texts).toContain(t);
    expect(has(dump(out), "Coffee shop 5)").found).toBe(false);
  });

  test("detects style, and rejects characters it cannot draw", () => {
    const src = statement();
    const doc = E.open({ bytes: src });
    expect(E.lines(doc, 0).find((l) => l.text.startsWith("Transactions"))!.font).toMatchObject({ family: "serif", bold: true });
    const at = { kind: "text" as const, page: 0, x: 40, y: 400, size: 12, color: [0, 0, 1], font: { family: "sans" as const, bold: false, italic: false } } satisfies Partial<E.Stamp>;
    expect(() => E.stamp({ bytes: src }, [{ ...at, text: "漢" }])).toThrow("漢");
    expect(pageText(E.stamp({ bytes: src }, [{ ...at, text: "Signed\nHello" }]))).toMatch(/Signed\s+Hello/);
  });

  test("draws a signature only on its page", () => {
    const src = statement();
    const out = E.stamp({ bytes: src }, [{ kind: "ink", page: 1, width: 4, color: [1, 0, 0], strokes: [[[100, 500], [200, 500]]] }]);
    const at = (p: number) => { const r = E.render(E.open({ bytes: out }), p, 1); return [...r.pixels.slice((500 * r.width + 150) * 4, (500 * r.width + 150) * 4 + 3)]; };
    expect(at(1)).toEqual([255, 0, 0]);
    expect(at(0)).not.toEqual([255, 0, 0]);
  });
});
