import type { OpenFile } from "./files";
import type { Opened, Rect } from "./pdf";
import type { Doc } from "./tray";

/** What a tool may do with the workspace around it. */
export type Workspace = {
  file(): OpenFile | null;
  page(): number;
  /** Redraws the overlay on the current page. */
  redraw(): void;
  /** Opens the tool's panel if it is minimized on a phone. */
  unfold(): void;
  /** The middle of the part of the page that is on screen, in PDF points. */
  centre(): { x: number; y: number };
  /** Goes to a page and brings an area of it on screen. */
  show(page: number, area: Rect): void;
  /** Replaces the document with the result of a change, keeping the old one for undo. */
  commit(job: () => Promise<Opened>, message: string): Promise<boolean>;
  /** Puts a new, unsaved document in the tray and shows it. */
  add(file: OpenFile): Doc;
};

export type ToolSession = {
  controls: HTMLElement;
  /** Draws on top of the page. `scale` is CSS pixels per PDF point. */
  overlay?(layer: HTMLElement, page: number, scale: number): void;
  /** Called after the document or the page changes. */
  changed?(): void;
  /** True while something is marked but not applied. Saving then would leave it out. */
  pending?(): boolean;
};

export type Tool = {
  id: string;
  name: string;
  color: string;
  ink: string;
  slot: 0 | 1 | 2;
  about: string;
  needsFile: boolean;
  grid?: boolean;
  start(ws: Workspace): ToolSession;
};
