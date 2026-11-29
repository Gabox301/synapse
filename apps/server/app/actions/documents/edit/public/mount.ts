import { Editor, Extension } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import type { Awareness } from "y-protocols/awareness";
import { yCursorPlugin, ySyncPlugin, yUndoPlugin } from "y-prosemirror";
import type * as Y from "yjs";
import { SynapseClient } from "@synapse/sdk";
import { indexedDbStorage } from "@synapse/sdk";
import { SUPPORTED_SCHEMA_VERSION } from "../../../../../../../packages/protocol/schema.ts";

export interface MountOptions {
  docId: string;
  ticket: string;
  baseUrl: string;
  /** Nombre visible para cursores remotos. */
  name?: string;
  /** Rol SSR (owner/editor/viewer). Viewer monta editor no editable. */
  role?: string;
  onError?: (code: string, message: string) => void;
}

export interface MountHandle {
  /**
   * null cuando el editor NO se montó: todavía no llegó `document:joined` o
   * el documento usa un schema TipTap que esta app no soporta (fail-closed).
   */
  editor: Editor | null;
  client: SynapseClient;
  /** Pide un ticket fresco y re-handshakea (resync por state vector). */
  reconnect: () => Promise<void>;
  destroy: () => void;
}

const CURSOR_COLORS = [
  "#e6194b",
  "#3cb44b",
  "#0082c8",
  "#f58231",
  "#911eb4",
  "#46f0f0",
  "#f032e6",
  "#008080",
];

interface CollabOptions {
  yXml: Y.XmlFragment | null;
  awareness: Awareness | null;
}

const Collaboration = Extension.create<CollabOptions>({
  name: "synapse-collab",
  addOptions() {
    return { yXml: null, awareness: null };
  },
  addProseMirrorPlugins() {
    const { yXml, awareness } = this.options;
    if (!yXml || !awareness) {
      throw new Error("synapse-collab sin yXml/awareness");
    }
    return [ySyncPlugin(yXml), yCursorPlugin(awareness), yUndoPlugin()];
  },
});

export function mountEditor(
  container: Element,
  opts: MountOptions,
): MountHandle {
  const showError = (code: string, message: string): void => {
    // READ_ONLY es estado esperado del viewer (ya hay banner dedicado): no mancha la UI.
    if (code === "READ_ONLY") return;
    const el = document.getElementById("syn-err");
    if (el) {
      el.hidden = false;
      el.textContent = `${code}: ${message}`;
    }
  };
  const onError = opts.onError ??
    ((code: string, message: string) => {
      console.error(`[synapse] ${code}: ${message}`);
      showError(code, message);
    });
  let editor: Editor | null = null;
  let destroyed = false;

  function setConn(state: "on" | "off" | "err" | "connecting", text: string): void {
    for (const id of ["syn-conn", "syn-conn-top"]) {
      const el = document.getElementById(id);
      if (!el) continue;
      el.setAttribute("data-state", state);
      el.textContent = text;
    }
  }

  function setSeq(seq: number): void {
    const el = document.getElementById("syn-seq");
    if (el) el.textContent = String(seq);
  }

  const client = new SynapseClient({
    documentId: opts.docId,
    ticket: opts.ticket,
    baseUrl: opts.baseUrl,
    onError,
    // Persistencia local real (Etapa 5): sobrevive cierre/recarga; al
    // volver, el snapshot hidrata el doc antes del handshake y el resync
    // trae solo el diff. mount.ts corre solo en browser (clientEntry).
    storage: indexedDbStorage(),
    // Fail-closed (Etapa 5): el editor se monta recién cuando el servidor
    // confirmó un schema TipTap soportado. Con uno más nuevo no se monta ni
    // se escribe: montar con un schema viejo podría borrar nodos desconocidos.
    onJoined: (info) => {
      if (destroyed) return;
      if (info.schemaVersion > SUPPORTED_SCHEMA_VERSION) {
        setConn("err", "versión no soportada");
        onError(
          "SCHEMA_UNSUPPORTED",
          `el documento usa schema v${info.schemaVersion} y esta app soporta v${SUPPORTED_SCHEMA_VERSION}: actualizá la app`,
        );
        return;
      }
      mountTiptap();
      setConn("on", "conectado");
      setSeq(info.seq);
    },
    onAck: ({ seq }) => {
      if (!destroyed) setSeq(seq);
    },
    onClose: () => {
      if (!destroyed) setConn("off", "desconectado — Reintentar");
    },
  });

  function mountTiptap(): void {
    container.replaceChildren();
    editor = new Editor({
      element: container,
      editable: opts.role !== "viewer",
      extensions: [
        StarterKit.configure({ undoRedo: false }),
        Collaboration.configure({
          yXml: client.doc.getXmlFragment("prosemirror"),
          awareness: client.awareness,
        }),
      ],
      content: "",
    });
  }

  const color = CURSOR_COLORS[client.awareness.clientID % CURSOR_COLORS.length];
  client.setPresence({
    user: { name: opts.name ?? `anon-${client.awareness.clientID}`, color },
  });

  const updateOnline = (): void => {
    const el = document.getElementById("syn-online");
    if (el) el.textContent = String(client.awareness.getStates().size);
  };
  client.awareness.on("change", updateOnline);
  updateOnline();

  client.connect().catch((err: unknown) => {
    setConn("err", "error de conexión");
    onError(
      "CONNECTION_FAILED",
      err instanceof Error ? err.message : String(err),
    );
  });

  async function reconnectNow(): Promise<void> {
    if (destroyed) return;
    setConn("connecting", "reconectando…");
    try {
      // baseUrl es ws(s):// para el socket; el ticket se pide por HTTP(S).
      const httpBase = opts.baseUrl.replace(/^ws/, "http");
      const res = await fetch(
        `${httpBase}/api/documents/${encodeURIComponent(opts.docId)}/ws-ticket`,
        { method: "POST", credentials: "same-origin" },
      );
      if (!res.ok) throw new Error(`ticket ${res.status}`);
      const body = await res.json() as { ticket?: string };
      if (!body.ticket) throw new Error("sin ticket");
      await client.reconnect(body.ticket);
    } catch (err) {
      setConn("err", "no se pudo reconectar — Reintentar");
      onError(
        "RECONNECT_FAILED",
        err instanceof Error ? err.message : String(err),
      );
      throw err;
    }
  }

  return {
    get editor() {
      return editor;
    },
    client,
    reconnect: reconnectNow,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      editor?.destroy();
      editor = null;
      client.close();
    },
  };
}
