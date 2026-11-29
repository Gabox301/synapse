import type { Handle } from "remix/component";

import type {
  DocActivity,
  DocumentMember,
  ListedDocument,
} from "../../realtime/persistence.ts";
import type { ShareLinkMeta } from "../../auth/sharelinks.ts";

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

function colorFor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) hash = ((hash * 31) + seed.charCodeAt(i)) >>> 0;
  return CURSOR_COLORS[hash % CURSOR_COLORS.length];
}

const MEMBER_ERRORS: Record<string, string> = {
  FORBIDDEN: "No tenés permiso para esa acción.",
  EMAIL_NOT_FOUND: "Ese email no está registrado.",
  LAST_OWNER: "El documento necesita al menos un owner: transferí antes de salir.",
  INVALID_ROLE: "Rol inválido (owner, editor o viewer).",
  INVALID_BODY: "Revisá los datos del formulario.",
  INVITE_INVALID: "Ese enlace ya no vale.",
};

function ago(iso: string): string {
  const s = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 10) return "ahora mismo";
  if (s < 60) return `hace ${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `hace ${m} min`;
  const h = Math.floor(m / 60);
  if (h < 24) return `hace ${h} h`;
  return `hace ${Math.floor(h / 24)} d`;
}

function recentAt(updatedAt: string): boolean {
  return Date.now() - new Date(updatedAt).getTime() < 3_600_000;
}

/**
 * Workspace rail (design/synapse-ide/02-workspace-rail): topbar con
 * breadcrumb, tabs, sidebar con filtro/secciones/miembros, rail derecho
 * con presencia y actividad real de PG, y statusbar con estado vivo.
 */
export function DocumentShell(
  handle: Handle<{
    docId: string;
    title: string;
    ticket: string;
    baseUrl: string;
    email: string;
    role: string;
    docs: ListedDocument[];
    q: string;
    members: DocumentMember[];
    activity: DocActivity[];
    origin: string;
    memberError?: string;
    shareToken?: string;
    shareLinks: ShareLinkMeta[];
    kind: string;
    language: string;
  }>,
) {
  const { docId, title, ticket, baseUrl, origin, email, role, docs, q, members, activity, memberError, shareToken, shareLinks, kind, language } = handle.props;
  const isCode = kind === "code";
  const mine = docs.filter((d) => d.mine);
  const shared = docs.filter((d) => !d.mine);
  const isOwner = role === "owner";
  const canEdit = role === "owner" || role === "editor";
  return () => (
    <html lang="es">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>Synapse — {title}</title>
        <link rel="stylesheet" href="/assets/app/ui/public/shell.css" />
        {isCode ? (
          <link rel="stylesheet" href="/assets/app/actions/documents/edit/public/code.bundle.css" />
        ) : null}
      </head>
      <body class="syn-ide">
        <header class="syn-topbar">
          <div class="syn-brandline">
            <a href="/documents" class="syn-logo">Synapse</a>
            <nav class="syn-crumbs" aria-label="Ubicación">
              <a href="/documents">Mis documentos</a>
              <span aria-hidden="true">/</span>
              <b>{title}</b>
            </nav>
          </div>
          <div class="syn-userbox">
            {isCode && role !== "viewer" ? (
              <form method="post" action={`/api/documents/${docId}/language`} class="syn-langform">
                <select name="language" aria-label="Lenguaje" defaultValue={language}>
                  <option value="typescript">TypeScript</option>
                  <option value="javascript">JavaScript</option>
                  <option value="python">Python</option>
                  <option value="rust">Rust</option>
                  <option value="go">Go</option>
                  <option value="sql">SQL</option>
                  <option value="json">JSON</option>
                  <option value="markdown">Markdown</option>
                  <option value="plaintext">Texto</option>
                </select>
                <button type="submit" class="syn-ghost">Cambiar</button>
              </form>
            ) : null}
            <span id="syn-conn-top" class="syn-dot" data-state="connecting">conectando</span>
            <span class="syn-email">{email}</span>
            <form method="post" action="/api/logout">
              <button type="submit" class="syn-ghost">Salir</button>
            </form>
          </div>
        </header>
        <div class="syn-ide-body">
          {/* Atajos SSR (anclas): en mobile la sidebar y el rail viven más abajo. */}
          <nav class="syn-jump" aria-label="Ir a una sección">
            <a href="#syn-editor-pane">Editor</a>
            <a href="#syn-docs">Documentos</a>
            <a href="#syn-members">Miembros</a>
            <a href="#syn-activity">Actividad</a>
          </nav>
          <aside class="syn-sidebar">
            {canEdit ? (
              <div class="syn-docsec">
                <div class="syn-sidehead"><span>Documento</span></div>
                <form method="post" action={`/api/documents/${docId}/rename`} class="syn-docform">
                  <input
                    type="text"
                    name="title"
                    defaultValue={title}
                    maxLength={200}
                    aria-label="Título del documento"
                  />
                  <button type="submit">Renombrar</button>
                </form>
                {isOwner ? (
                  <form
                    method="post"
                    action={`/api/documents/${docId}/delete`}
                    class="syn-docform"
                    data-confirm="Borrar este documento? Va a la papelera."
                  >
                    <button type="submit" class="syn-danger">Borrar</button>
                  </form>
                ) : null}
              </div>
            ) : null}
            <div class="syn-sidehead" id="syn-docs" tabindex={-1}>
              <span>Documentos</span>
              <a href="/documents" class="syn-mini">＋</a>
            </div>
            <form method="get" class="syn-filterrow">
              <input type="search" name="q" value={q} placeholder="Filtrar…" aria-label="Filtrar documentos" />
            </form>
            <ul class="syn-sidelist">
              {mine.map((d) => (
                <li key={d.id} class={d.id === docId ? "syn-active" : ""}>
                  <a href={`/documents/${d.id}`}>{d.title || d.id}</a>
                  <span class={recentAt(d.updatedAt) ? "syn-st-ok" : "syn-st-idle"} title={d.updatedAt}>●</span>
                </li>
              ))}
            </ul>
            {shared.length > 0 ? (
              <div class="syn-sidesec">
                <div class="syn-sidehead"><span>Compartidos conmigo</span></div>
                <ul class="syn-sidelist">
                  {shared.map((d) => (
                    <li key={d.id} class={d.id === docId ? "syn-active" : ""}>
                      <a href={`/documents/${d.id}`}>{d.title || d.id}</a>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            <div class="syn-sidesec" id="syn-members" tabindex={-1}>
              <div class="syn-sidehead"><span>Miembros</span></div>
              <ul class="syn-members">
                {members.map((m) => (
                  <li key={m.userId}>
                    <i style={{ background: colorFor(m.email) }}>{m.email.slice(0, 1).toUpperCase()}</i>
                    <span>{m.email}<small>{m.email === email ? "vos" : m.role}</small></span>
                    <span class="syn-role">{m.role}</span>
                  </li>
                ))}
              </ul>
              {isOwner ? (
                <form method="post" action={`/api/documents/${docId}/members`} class="syn-miniform">
                  <input type="email" name="email" required placeholder="email@x.test" aria-label="Email del miembro" />
                  <select name="role" aria-label="Rol" defaultValue="editor">
                    <option value="editor">editor</option>
                    <option value="viewer">viewer</option>
                    <option value="owner">owner</option>
                  </select>
                  <button type="submit">Agregar</button>
                </form>
              ) : null}
              {isOwner ? members.filter((m) => m.email !== email).map((m) => (
                <form key={m.userId} method="post" action={`/api/documents/${docId}/members/remove`} class="syn-miniform">
                  <input type="hidden" name="userId" value={m.userId} />
                  <span className="syn-note">{m.email}</span>
                  <button type="submit" className="syn-danger">Quitar</button>
                </form>
              )) : null}
            </div>
            {isOwner ? (
              <div className="syn-sidesec">
                <div className="syn-sidehead"><span>Enlaces de invitación</span></div>
                {shareToken ? (
                  <div className="syn-linkbox">
                    <p className="syn-note">Link creado — compartilo (vale una vez visible acá):</p>
                    <input type="text" readonly value={`${origin}/join/${shareToken}`} aria-label="Enlace de invitación" />
                  </div>
                ) : null}
                <form method="post" action={`/api/documents/${docId}/share`} className="syn-miniform">
                  <select name="role" aria-label="Rol del enlace" defaultValue="editor">
                    <option value="editor">editor</option>
                    <option value="viewer">viewer</option>
                  </select>
                  <input type="number" name="maxUses" defaultValue={10} min={1} aria-label="Usos máximos" />
                  <button type="submit">Crear link</button>
                </form>
                {shareLinks.filter((l) => !l.revoked).map((l) => (
                  <form key={l.id} method="post" action={`/api/documents/${docId}/share/revoke`} className="syn-miniform">
                    <input type="hidden" name="linkId" value={l.id} />
                    <span className="syn-note">{l.role} · {l.usedCount}/{l.maxUses ?? "∞"} usos · vence {l.expiresAt.slice(0, 10)}</span>
                    <button type="submit" className="syn-danger">Revocar</button>
                  </form>
                ))}
              </div>
            ) : null}
          </aside>
          <div class="syn-main">
            {/* El error de `?error=` (miembros, links, lenguaje) se muestra acá:
                arriba de las tabs y visible en cualquier viewport. */}
            {memberError ? (
              <p class="syn-error syn-errorbar" role="alert">{MEMBER_ERRORS[memberError] ?? memberError}</p>
            ) : null}
            <div class="syn-tabs" role="tablist">
              <a href={`/documents/${docId}`} role="tab" aria-selected="true">{title}</a>
              <a href="/documents" role="tab" aria-selected="false" title="Todos">＋</a>
            </div>
            <main class="syn-editorpane" id="syn-editor-pane" tabindex={-1}>
              {role === "viewer" ? (
                <p class="syn-note" role="note">Solo lectura — tenés acceso de viewer en este documento.</p>
              ) : null}
              <p id="syn-err" class="syn-error" hidden></p>
              {isCode ? (
                <div
                  id="syn-code-editor"
                  data-doc-id={docId}
                  data-ticket={ticket}
                  data-base-url={baseUrl}
                  data-language={language}
                  data-role={role}
                  data-name={email.split("@")[0] || "anon"}
                >
                  <p>Conectando al documento…</p>
                </div>
              ) : (
                <div
                  id="syn-editor"
                  data-doc-id={docId}
                  data-ticket={ticket}
                  data-base-url={baseUrl}
                  data-role={role}
                  data-name={email.split("@")[0] || "anon"}
                >
                  <p>Conectando al documento…</p>
                </div>
              )}
            </main>
          </div>
          <aside class="syn-rail">
            <div>
              <div class="syn-sidehead"><span>En línea — <b id="syn-online">…</b></span></div>
              <p class="syn-note">Los cursores aparecen en el editor con el color de cada miembro.</p>
            </div>
            <div id="syn-activity" tabindex={-1}>
              <div class="syn-sidehead"><span>Actividad</span></div>
              {activity.length === 0 ? (
                <p class="syn-empty">Todavía no hay commits en este documento.</p>
              ) : (
                <ul class="syn-feed">
                  {activity.map((a) => (
                    <li key={a.seq}>
                      <b>{a.email ?? "alguien"}</b> confirmó seq {a.seq}
                      <time>{ago(a.at)}</time>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </aside>
        </div>
        <footer class="syn-status">
          <span id="syn-conn" class="syn-dot" data-state="connecting">conectando…</span>
          <button id="syn-retry" type="button" class="syn-retry">Reintentar</button>
          <span class="syn-sep">·</span>
          <span>rol: {role}</span>
          <span class="syn-sep">·</span>
          <span>
            seq: <b id="syn-seq">…</b>
          </span>
        </footer>
        {/* El renderer descarta props on*: la confirmación vive en data-confirm. */}
        <script type="module">
          {`for (const form of document.querySelectorAll("form[data-confirm]")) {
  form.addEventListener("submit", (event) => {
    if (!confirm(form.getAttribute("data-confirm") || "")) event.preventDefault();
  });
}`}
        </script>
        {isCode ? (
          <script type="module" src="/assets/app/actions/documents/edit/public/code.bundle.js"></script>
        ) : (
          <script type="module" src="/assets/app/actions/documents/edit/public/editor.bundle.js"></script>
        )}
      </body>
    </html>
  );
}
