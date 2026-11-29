// Entrada plana del editor (Etapa UI): se empaqueta con esbuild a
// editor.bundle.js autocontenido. Lee la sesión de los data attrs que
// renderiza DocumentShell y monta TipTap vía mountEditor.
// (El `clientEntry` de Remix no resolvía bare imports en browser.)
import { mountEditor } from "./mount.ts";

const el = document.getElementById("syn-editor");
if (!el) throw new Error("syn-editor no encontrado");
const { docId, ticket, baseUrl, name, role } = el.dataset;
if (!docId || !ticket || !baseUrl) throw new Error("faltan datos de sesión del editor");

const handle = mountEditor(el, { docId, ticket, baseUrl, name: name || undefined, role: role || undefined });

document.getElementById("syn-retry")?.addEventListener("click", () => {
  handle.reconnect().catch(() => {});
});
