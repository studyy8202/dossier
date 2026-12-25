import { drag, field, h, toast } from "../dom";
import { pdf, type FontStyle, type Stamp } from "../pdf";
import type { Tool } from "../tool";

type TextItem = Extract<Stamp, { kind: "text" }>;
type InkItem = { kind: "ink"; page: number; x: number; y: number; w: number; h: number; strokes: [number, number][][]; color: number[]; pen: number };
type Item = TextItem | InkItem;

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
const css = (c: number[]) => `rgb(${c.map((v) => v * 255).join(" ")})`;
const LEADING = 1.25, BASELINE = 0.97; // matches the line spacing the engine writes

export const sign: Tool = {
  id: "sign", name: "Text & Sign", color: "#1f4bd8", ink: "#fff", slot: 1, needsFile: true,
  about: "Type on the page or drop in your signature.",
  start(ws) {
    let items: Item[] = [];
    let selected: Item | null = null;

    const text = h("textarea", { rows: 2, placeholder: "Type here" });
    const size = h("input", { type: "number", min: 4, max: 200, value: "14" });
    const color = h("input", { type: "color", value: "#1a1a1a" });
    const style = h("select", {}, h("option", { value: "sans" }, "Sans"), h("option", { value: "serif" }, "Serif"), h("option", { value: "mono" }, "Mono"));
    const bold = h("input", { type: "checkbox" });

    const read = () => ({ size: Math.max(4, Math.min(200, Number(size.value) || 14)), color: rgb(color.value), font: { family: style.value as FontStyle["family"], bold: bold.checked, italic: false } });
    // Editing the fields restyles the selected text.
    for (const el of [text, size, color, style, bold]) el.addEventListener("input", () => {
      if (selected?.kind === "text") { Object.assign(selected, read(), { text: text.value }); ws.redraw(); }
    });
    const addText = () => {
      if (!text.value.trim()) return toast("Type some text first.", true);
      const { x, y } = ws.centre();
      items.push((selected = { kind: "text", page: ws.page(), x: x - 60, y, text: text.value, ...read() }));
      ws.redraw();
    };

    const pad = h("canvas", { width: 560, height: 200, "aria-label": "Draw your signature here" });
    const pen = pad.getContext("2d")!;
    let strokes: [number, number][][] = [];
    const clear = () => { strokes = []; pen.clearRect(0, 0, pad.width, pad.height); };
    pad.onpointerdown = (e) => {
      const box = pad.getBoundingClientRect(), k = pad.width / box.width;
      const from: [number, number] = [(e.clientX - box.left) * k, (e.clientY - box.top) * k];
      const stroke = [from];
      strokes.push(stroke);
      pen.lineWidth = 5; pen.lineCap = pen.lineJoin = "round"; pen.strokeStyle = color.value;
      const line = (to: [number, number]) => { pen.beginPath(); pen.moveTo(...stroke.at(-1)!); pen.lineTo(...to); pen.stroke(); };
      line(from);
      drag(e, (dx, dy) => { const to: [number, number] = [from[0] + dx * k, from[1] + dy * k]; line(to); stroke.push(to); });
    };
    const addInk = () => {
      const pts = strokes.flat();
      if (!pts.length) return toast("Draw your signature in the box first.", true);
      const x0 = Math.min(...pts.map((p) => p[0])) - 3, y0 = Math.min(...pts.map((p) => p[1])) - 3;
      const w = Math.max(...pts.map((p) => p[0])) + 3 - x0, hh = Math.max(...pts.map((p) => p[1])) + 3 - y0;
      const { x, y } = ws.centre(), wide = Math.min(160, w);
      selected = { kind: "ink", page: ws.page(), x: x - wide / 2, y, w: wide, h: (wide * hh) / w, color: rgb(color.value), pen: 5 / w, strokes: strokes.map((s) => s.map(([a, b]) => [(a - x0) / w, (b - y0) / w])) };
      items.push(selected);
      clear();
      ws.redraw();
    };

    const apply = async () => {
      if (!items.length) return toast("Add text or a signature first.", true);
      const stamps = items.map((i): Stamp => i.kind === "text" ? i : { kind: "ink", page: i.page, color: i.color, width: i.pen * i.w, strokes: i.strokes.map((s) => s.map(([a, b]) => [i.x + a * i.w, i.y + b * i.w])) });
      if (await ws.commit(() => pdf.stamp(ws.file()!.id, stamps), "Added to the page")) { items = []; selected = null; ws.redraw(); }
    };

    return {
      controls: h("div", {},
        text,
        h("div.row", {}, field("Size", size), field("Colour", color), field("Font", style), h("label.check", {}, bold, "Bold")),
        h("button", { onclick: addText }, "Place text"),
        h("div.pad", {}, pad, h("button", { onclick: clear }, "Clear")),
        h("button", { onclick: addInk }, "Place signature"),
        h("button.primary", { onclick: apply }, "Apply to PDF")),
      pending: () => items.length > 0,
      overlay(layer, page, scale) {
        layer.onpointerdown = () => { if (selected) { selected = null; ws.redraw(); } };
        for (const item of items.filter((i) => i.page === page)) {
          const el = h("div.item", { tabIndex: 0, "aria-label": item.kind === "text" ? `Text: ${item.text}` : "Signature" });
          const place = () => {
            if (item.kind === "text") el.style.cssText = `left:${item.x * scale}px;top:${(item.y - item.size * BASELINE) * scale}px;font:${item.font.bold ? 700 : 400} ${item.size * scale}px/${LEADING} ${{ sans: "Helvetica,Arial,sans-serif", serif: "Times New Roman,serif", mono: "Courier New,monospace" }[item.font.family]};color:${css(item.color)}`;
            else el.style.cssText = `left:${item.x * scale}px;top:${item.y * scale}px;width:${item.w * scale}px;height:${item.h * scale}px`;
          };
          if (item.kind === "text") el.append(item.text);
          else {
            el.innerHTML = `<svg viewBox="0 0 1 ${item.h / item.w}" fill="none" stroke="${css(item.color)}" stroke-width="${item.pen}" stroke-linecap="round" stroke-linejoin="round">${item.strokes.map((s) => `<path d="M${s.map((p) => p.join(" ")).join("L")}${s.length === 1 ? "l0 0" : ""}"/>`).join("")}</svg>`;
            const grip = h("span.grip", {});
            grip.onpointerdown = (e) => { const { w, h: hh } = item; drag(e, (dx) => { item.w = Math.max(20, w + dx / scale); item.h = (hh / w) * item.w; place(); }); };
            el.append(grip);
          }
          el.append(h("button", { "aria-label": "Remove", onpointerdown: (e: Event) => e.stopPropagation(), onclick: () => { items = items.filter((i) => i !== item); selected = null; ws.redraw(); } }, "×"));
          const select = () => {
            selected = item;
            layer.querySelector(".selected")?.classList.remove("selected");
            el.classList.add("selected");
            if (item.kind === "text") {
              text.value = item.text; size.value = String(item.size); style.value = item.font.family; bold.checked = item.font.bold;
              color.value = "#" + item.color.map((v) => Math.round(v * 255).toString(16).padStart(2, "0")).join("");
            }
          };
          el.classList.toggle("selected", item === selected);
          el.onpointerdown = (e) => { select(); const { x, y } = item; drag(e, (dx, dy) => { item.x = x + dx / scale; item.y = y + dy / scale; place(); }); };
          el.onkeydown = (e) => {
            const by = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
            if (!by || e.target !== el) return;
            e.preventDefault();
            item.x += by[0] * (e.shiftKey ? 10 : 1);
            item.y += by[1] * (e.shiftKey ? 10 : 1);
            place();
          };
          place();
          layer.append(el);
        }
      },
    };
  },
};
