// resolveRole: directo, workspace, creador, extraño (Etapa 4 T2).
import { assert, assertEquals } from "jsr:@std/assert";
import {
  addDocumentMember,
  createDocument,
  removeDocumentMember,
  removeMemberGuarded,
  renameDocument,
  resolveRole,
  setMemberRole,
  softDeleteDocument,
} from "./access.ts";
import { createUser } from "./sessions.ts";
import { getPool } from "../realtime/persistence.ts";
import { listDocumentsForUser } from "../realtime/persistence.ts";
import { hashPassword } from "./password.ts";

async function pgUp(): Promise<boolean> {
  try {
    await getPool().query("SELECT 1");
    return true;
  } catch {
    return false;
  }
}

Deno.test("resolveRole respeta jerarquía de acceso", async (t) => {
  if (!await pgUp()) {
    console.log("SKIP: sin postgres");
    return;
  }
  const mkUser = async (tag: string) =>
    await createUser({ email: `${tag}-${Date.now()}@test.local`, passwordHash: await hashPassword("x".repeat(10)) });
  const creator = await mkUser("t2own");
  const member = await mkUser("t2mem");
  const stranger = await mkUser("t2str");
  const docId = await createDocument({ title: "t2", createdBy: creator });

  await t.step("creador es owner", async () => {
    assertEquals(await resolveRole(creator, docId), "owner");
  });

  await t.step("extraño no tiene rol", async () => {
    assertEquals(await resolveRole(stranger, docId), null);
  });

  await t.step("documento inexistente da null", async () => {
    assertEquals(await resolveRole(creator, "doc-que-no-existe"), null);
  });

  await t.step("miembro directo manda sobre defecto", async () => {
    await addDocumentMember(docId, member, "viewer");
    assertEquals(await resolveRole(member, docId), "viewer");
    await addDocumentMember(docId, member, "editor");
    assertEquals(await resolveRole(member, docId), "editor");
  });

  await t.step("miembro de workspace hereda rol", async () => {
    const wsId = `ws_${Date.now()}`;
    await getPool().query("INSERT INTO workspaces (id, name, owner_id) VALUES ($1, 't', $2)", [wsId, creator]);
    await getPool().query(
      "INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'viewer')",
      [wsId, member],
    );
    const wdoc = await createDocument({ title: "wsdoc", createdBy: creator, workspaceId: wsId });
    // member ya es editor directo en docId, pero en wdoc solo hereda viewer.
    assertEquals(await resolveRole(member, wdoc), "viewer");
    assertEquals(await resolveRole(creator, wdoc), "owner");
    await getPool().query("DELETE FROM documents WHERE id = $1", [wdoc]);
    await getPool().query("DELETE FROM workspaces WHERE id = $1", [wsId]);
  });

  await t.step("revocar quita el acceso", async () => {
    await addDocumentMember(docId, member, "viewer");
    assertEquals(await resolveRole(member, docId), "viewer");
    await removeDocumentMember(docId, member);
    assertEquals(await resolveRole(member, docId), null);
  });

  await getPool().query("DELETE FROM documents WHERE id = $1", [docId]);
  for (const u of [creator, member, stranger]) {
    await getPool().query("DELETE FROM users WHERE id = $1", [u]);
  }
});

Deno.test("gestión de miembros con resguardos", async (t) => {
  if (!await pgUp()) {
    console.log("SKIP: sin postgres");
    return;
  }
  const mkUser = async (tag: string) =>
    await createUser({ email: `${tag}-${Date.now()}@test.local`, passwordHash: await hashPassword("x".repeat(10)) });
  const owner = await mkUser("t5own");
  const ed = await mkUser("t5ed");
  const out = await mkUser("t5out");
  const docId = await createDocument({ title: "t5", createdBy: owner });
  await addDocumentMember(docId, ed, "editor");

  async function codeOf(fn: () => Promise<unknown>): Promise<string> {
    try {
      await fn();
      return "SIN_ERROR";
    } catch (e) {
      return String((e as Error).message).split(":")[0];
    }
  }

  await t.step("no-owner no puede gestionar", async () => {
    assertEquals(await codeOf(() => setMemberRole(docId, out, "viewer", ed)), "FORBIDDEN");
    assertEquals(await codeOf(() => removeMemberGuarded(docId, ed, ed)), "FORBIDDEN");
  });

  await t.step("owner agrega y cambia rol", async () => {
    await setMemberRole(docId, out, "viewer", owner);
    assertEquals(await resolveRole(out, docId), "viewer");
    await setMemberRole(docId, out, "editor", owner);
    assertEquals(await resolveRole(out, docId), "editor");
  });

  await t.step("rol inválido se rechaza", async () => {
    assertEquals(await codeOf(() => setMemberRole(docId, out, "admin", owner)), "INVALID_ROLE");
  });

  await t.step("no se puede dejar sin owners", async () => {
    assertEquals(await codeOf(() => setMemberRole(docId, owner, "editor", owner)), "LAST_OWNER");
    assertEquals(await codeOf(() => removeMemberGuarded(docId, owner, owner)), "LAST_OWNER");
  });

  await t.step("con dos owners sí se puede salir", async () => {
    await setMemberRole(docId, ed, "owner", owner);
    await setMemberRole(docId, owner, "editor", ed);
    assertEquals(await resolveRole(owner, docId), "editor");
    await removeMemberGuarded(docId, owner, ed);
    assertEquals(await resolveRole(owner, docId), "owner");
  });

  await t.step("quitar miembro normal lo deja sin acceso", async () => {
    await removeMemberGuarded(docId, out, ed);
    assertEquals(await resolveRole(out, docId), null);
  });

  await getPool().query("DELETE FROM documents WHERE id = $1", [docId]);
  for (const u of [owner, ed, out]) {
    await getPool().query("DELETE FROM users WHERE id = $1", [u]);
  }
});

Deno.test("ciclo de vida: rename + papelera soft", async (t) => {
  if (!await pgUp()) {
    console.log("SKIP: sin postgres");
    return;
  }
  const mkUser = async (tag: string) =>
    await createUser({ email: `${tag}-${Date.now()}@test.local`, passwordHash: await hashPassword("x".repeat(10)) });
  const owner = await mkUser("lcown");
  const ed = await mkUser("lced");
  const vw = await mkUser("lcvw");
  const out = await mkUser("lcout");
  const docId = await createDocument({ title: "lc", createdBy: owner });
  await addDocumentMember(docId, ed, "editor");
  await addDocumentMember(docId, vw, "viewer");

  async function codeOf(fn: () => Promise<unknown>): Promise<string> {
    try {
      await fn();
      return "SIN_ERROR";
    } catch (e) {
      return String((e as Error).message).split(":")[0];
    }
  }

  await t.step("owner y editor renombran, viewer y extraño no", async () => {
    await renameDocument(docId, "nuevo titulo", owner);
    await renameDocument(docId, "titulo ed", ed);
    assertEquals(await codeOf(() => renameDocument(docId, "x", vw)), "FORBIDDEN");
    assertEquals(await codeOf(() => renameDocument(docId, "x", out)), "FORBIDDEN");
    const { rows } = await getPool().query<{ title: string }>(
      "SELECT title FROM documents WHERE id = $1",
      [docId],
    );
    assertEquals(rows[0].title, "titulo ed");
  });

  await t.step("titulo vacio se rechaza", async () => {
    assertEquals(await codeOf(() => renameDocument(docId, "   ", owner)), "INVALID_BODY");
  });

  await t.step("solo owner borra; borrado sale de la lista", async () => {
    assertEquals(await codeOf(() => softDeleteDocument(docId, ed)), "FORBIDDEN");
    await softDeleteDocument(docId, owner);
    const { rows } = await getPool().query<{ deleted_at: Date | null }>(
      "SELECT deleted_at FROM documents WHERE id = $1",
      [docId],
    );
    assert(rows[0].deleted_at !== null);
    const listed = await listDocumentsForUser(owner);
    assert(!listed.some((d) => d.id === docId));
  });

  await getPool().query("DELETE FROM documents WHERE id = $1", [docId]);
  for (const u of [owner, ed, vw, out]) {
    await getPool().query("DELETE FROM users WHERE id = $1", [u]);
  }
});
