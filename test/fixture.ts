// Fake bank statements only. Never put a real one in this repository.
import * as mupdf from "mupdf";

const text = (x: number, y: number, s: string, size = 11, font = "F1") => `BT /${font} ${size} Tf ${x} ${y} Td (${s}) Tj ET\n`;

export type Options = { pages?: number; rotate?: 0 | 90 | 180 | 270; password?: string };

/** 595x842 pages: personal header on top (shared form XObject), transactions in the middle, footer below. */
export function statement({ pages = 3, rotate = 0, password }: Options = {}): Uint8Array {
  const doc = new mupdf.PDFDocument();
  const F1 = doc.addSimpleFont(new mupdf.Font("Helvetica"));
  const F2 = doc.addSimpleFont(new mupdf.Font("Times-Bold"));
  const header = doc.addStream(
    "0.9 0.9 1 rg 0 742 595 100 re f 0 g " + text(40, 800, "JANE SECRETNAME", 14, "F2") + text(40, 780, "Account 99887766") +
      "/Span <</ActualText (ACTUALSECRET)>> BDC " + text(40, 760, "12 Hidden Street") + "EMC\n",
    { Type: "XObject", Subtype: "Form", BBox: [0, 0, 595, 842], Resources: { Font: { F1, F2 } } },
  );
  for (let i = 0; i < pages; i++) {
    const body = "/H Do\n" + text(40, 650, `Transactions page ${i + 1}`, 16, "F2") +
      Array.from({ length: 12 }, (_, r) => text(40, 620 - r * 12, `Coffee shop ${r + 1}`) + text(480, 620 - r * 12, `-${r + 1}.50`)).join("") +
      text(40, 30, `Footer REF-555-${i + 1}`, 8);
    doc.insertPage(-1, doc.addPage([0, 0, 595, 842], rotate, { Font: { F1, F2 }, XObject: { H: header } }, body));
  }
  const first = doc.loadPage(0);
  const note = first.createAnnotation("Text");
  note.setRect([300, 40, 320, 60]);
  note.setContents("NOTESECRET");
  note.update();

  const field = doc.addObject({
    Type: "Annot", Subtype: "Widget", FT: "Tx", T: doc.newString("holder"), V: doc.newString("FIELDSECRET"),
    Rect: [300, 760, 500, 780], F: 4, DA: doc.newString("/F1 11 Tf 0 g"), P: doc.findPage(0),
  });
  const annots = doc.findPage(0).get("Annots");
  annots.push(field);
  const root = doc.getTrailer().get("Root");
  root.put("AcroForm", { Fields: [field], DR: { Font: { F1 } } });
  root.put("Metadata", doc.addStream("<x>XMPSECRET</x>", { Type: "Metadata", Subtype: "XML" }));
  doc.setMetaData("info:Title", "TITLESECRET");
  doc.insertEmbeddedFile("a.txt", doc.addEmbeddedFile("a.txt", "text/plain", "ATTACHSECRET", new Date(0), new Date(0)));
  doc.outlineIterator().insert({ title: "OUTLINESECRET", uri: "#page=1", open: true });

  const options = password ? `garbage,encrypt=aes-256,user-password=${password},owner-password=${password}` : "garbage";
  return doc.saveToBuffer(options).asUint8Array().slice();
}

/** Everything in the file, decompressed, so a leak cannot hide in an unused object or stream. */
export function dump(bytes: Uint8Array, password?: string): string {
  const doc = mupdf.Document.openDocument(bytes, "application/pdf").asPDF()!;
  if (password) doc.authenticatePassword(password);
  let out = doc.getTrailer().toString();
  for (let i = 1; i < doc.countObjects(); i++) {
    const o = doc.newIndirect(i);
    const r = o.resolve();
    out += "\n" + r.toString(false, true);
    if (o.isStream()) out += "\n" + Buffer.from(o.readStream().asUint8Array()).toString("latin1");
  }
  return out + Buffer.from(bytes).toString("latin1");
}

export function pageText(bytes: Uint8Array, page = 0, password?: string): string {
  const doc = mupdf.Document.openDocument(bytes, "application/pdf");
  if (password) doc.authenticatePassword(password);
  return doc.loadPage(page).toStructuredText("clip=no").asText();
}
