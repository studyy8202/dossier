import { h } from "./dom";
import { tools } from "./tools";
import { acceptDrops, trayBar } from "./tray";

const TAB = `<svg viewBox="0 0 200 40" preserveAspectRatio="none" aria-hidden="true"><path d="M0 41C17 41 17 0 36 0H164C183 0 183 41 200 41Z" fill="currentColor"/></svg>`;

const SOURCE_URL: string | undefined = import.meta.env.VITE_SOURCE_URL;

export const topbar = (...right: (Node | string | undefined)[]) =>
  h("header.top", {}, h("a.brand", { href: "#", "aria-label": "Dossier, all tools" }, "dossier"), ...right);

export function home() {
  const show = (open: HTMLElement | null) => { for (const f of folders) f.classList.toggle("open", f === open); };
  const folders: HTMLElement[] = tools.map((tool) => {
    const link = h("a.tab", { href: `#${tool.id}` });
    link.innerHTML = TAB;
    link.append(h("span", {}, tool.name));
    const folder = h("li.folder", { style: `--c:${tool.color};--ink:${tool.ink};--slot:${tool.slot}` },
      link,
      h("div.sheet", {},
        h("div.peek", {},
          h("p", {}, tool.about),
          h("a.go", { href: `#${tool.id}`, tabIndex: -1, "aria-hidden": "true" }, "Open"))));
    const open = () => show(folder);
    folder.onpointerenter = (e) => { if (e.pointerType === "mouse") open(); };
    link.onfocus = () => { if (link.matches(":focus-visible")) open(); };
    link.onblur = () => folder.classList.remove("open");
    // Touch has no hover: the first tap opens the folder, the second starts the tool.
    let touch = false;
    folder.onpointerdown = (e) => { touch = e.pointerType !== "mouse"; };
    folder.onclick = (e) => {
      if (touch && !folder.classList.contains("open")) {
        e.preventDefault();
        open();
        // A folder low on the screen opens below the edge, so follow it once it has finished opening.
        const behavior = matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
        setTimeout(() => folder.scrollIntoView({ block: "nearest", behavior }), 460);
      }
      else if (!(e.target as Element).closest("a")) location.hash = tool.id;
    };
    return folder;
  });
  const stack = h("ul.stack", {}, ...folders);
  stack.onpointerleave = (e) => { if (e.pointerType === "mouse") show(null); };
  const bar = trayBar(() => true, () => {});
  const el = h("main.home", {},
    topbar(h("span.mono", {}, "Files stay on this device"),
      // Set by the Pages workflow. A new tab keeps the open PDFs, which live in memory only.
      SOURCE_URL && h("a.source", { href: SOURCE_URL, target: "_blank", rel: "noopener" }, "Source")),
    h("p.crumb", {}, "Six tools"),
    h("h1", {}, "What needs doing?"),
    bar.el,
    h("p.mono.tray-note", {}, "Open PDFs wait here for any tool. Closing or reloading the app clears them.",
      h("span.notice", {}, h("b", {}, "Use at your own risk."), " Provided as is, with no warranty and no security review. Get your company's approval before using work files, and check redacted files before sharing.")),
    stack);
  acceptDrops(el, bar.add);
  return el;
}
