type Props = Record<string, unknown>;
type Child = Node | string | null | false | undefined;

/** h("button.primary", { onclick }, "Save") */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K | `${K}.${string}`, props: Props = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const [name, ...classes] = tag.split(".");
  const el = document.createElement(name) as HTMLElementTagNameMap[K];
  if (classes.length) el.className = classes.join(" ");
  for (const [k, v] of Object.entries(props)) {
    if (k === "style") el.style.cssText = String(v);
    else if (k in el && !k.startsWith("aria")) (el as any)[k] = v;
    else if (v !== undefined && v !== false) el.setAttribute(k, String(v));
  }
  el.append(...children.filter((c): c is Node | string => c !== null && c !== false && c !== undefined));
  return el;
}

export const field = (label: string, input: HTMLElement) => h("label.field", {}, h("span", {}, label), input);

/** Returns to the previous step of a tool. */
export const backButton = (onclick: () => void) => h("button.back", { type: "button", onclick }, "← Back");

let toastTimer = 0;
export function toast(message: string, error = false) {
  const el = document.getElementById("toast")!;
  el.textContent = message;
  el.className = error ? "show error" : "show";
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => (el.className = ""), error ? 9000 : 4000);
}

/** Runs one job at a time behind a busy bar, and reports failures. Returns undefined if it failed. */
export async function busy<T>(job: () => Promise<T>): Promise<T | undefined> {
  if (document.body.classList.contains("busy")) return;
  document.body.classList.add("busy");
  try {
    return await job();
  } catch (e) {
    toast(e instanceof Error ? e.message : String(e), true);
  } finally {
    document.body.classList.remove("busy");
  }
}

/** Follows one pointer from pointerdown until release. */
export function drag(e: PointerEvent, move: (dx: number, dy: number) => void, end?: () => void) {
  const el = e.currentTarget as HTMLElement;
  e.preventDefault();
  e.stopPropagation();
  el.setPointerCapture(e.pointerId);
  const onMove = (m: PointerEvent) => move(m.clientX - e.clientX, m.clientY - e.clientY);
  const stop = () => {
    el.removeEventListener("pointermove", onMove);
    el.removeEventListener("pointerup", stop);
    el.removeEventListener("pointercancel", stop);
    end?.();
  };
  el.addEventListener("pointermove", onMove);
  el.addEventListener("pointerup", stop);
  el.addEventListener("pointercancel", stop);
}
