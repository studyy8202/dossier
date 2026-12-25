import "./style.css";
import { home } from "./home";
import { tools } from "./tools";
import { workspace } from "./workspace";

const app = document.getElementById("app")!;
let leave: (() => boolean) | null = null;

// The address hash is the route, so the phone's back button works.
function route() {
  const tool = tools.find((t) => `#${t.id}` === location.hash);
  if (leave && !leave()) return;
  leave = null;
  window.scrollTo(0, 0);
  if (!tool) return app.replaceChildren(home());
  const ws = workspace(tool);
  leave = ws.leave;
  app.replaceChildren(ws.el);
}
addEventListener("hashchange", route);
route();
