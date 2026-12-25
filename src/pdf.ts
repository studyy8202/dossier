import type { Api } from "./worker";
export type { Opened } from "./worker";
export type { Box, Line, Match, PageArea, Query, PageSize, Rect, Stamp, FontStyle } from "./engine";

const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
const waiting = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
let calls = 0;
let dead: Error | null = null;
let markReady!: () => void;
const ready = new Promise<void>((r) => (markReady = r));

worker.onmessage = ({ data }) => {
  if (data.ready) return markReady();
  const w = waiting.get(data.call);
  waiting.delete(data.call);
  if ("error" in data) w?.reject(new Error(data.error));
  else w?.resolve(data.value);
};
worker.onerror = () => {
  dead = new Error("The PDF engine stopped. Reload the page. Unsaved changes are lost.");
  for (const w of waiting.values()) w.reject(dead);
  waiting.clear();
  markReady();
};

type Remote = { [K in keyof Api]: (...args: Parameters<Api[K]>) => Promise<Awaited<ReturnType<Api[K]>>> };
export const pdf = new Proxy({} as Remote, {
  get: (_t, op: string) => async (...args: unknown[]) => {
    await ready;
    if (dead) throw dead;
    return new Promise((resolve, reject) => {
      const call = ++calls;
      waiting.set(call, { resolve, reject });
      worker.postMessage({ call, op, args });
    });
  },
});
