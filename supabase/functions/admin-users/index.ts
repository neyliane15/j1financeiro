// Edge Function: admin-users
// Gerenciamento de empresas e usuários pelo administrador (role 'admin').
// Chamada pelo frontend: supabase.functions.invoke('admin-users', { body: { action, ... } })
//
// Ações (ver docs/CONTRATO.md):
//   create_company_user  { company: {name, document?, email?, phone?} | company_id,
//                          user: {email, password, full_name, role} }  -> { company_id, user_id }
//   list_users           {}                                              -> { users: [...] }
//   update_user          { user_id, full_name?, role?, active?, password?, company_id? } -> { user }
//   delete_user          { user_id }                                     -> { success: true }
//   set_company_active   { company_id, active }                          -> { company }
//   delete_company       { company_id }  (extra: remove empresa + usuários do auth) -> { success: true }
//
// Erros: { error: string } com status HTTP apropriado.
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";

const corsHeaders: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-region",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Max-Age": "86400",
};

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

const COMPANY_ROLES = ["company_admin", "company_user"] as const;
const ALL_ROLES = ["admin", "company_admin", "company_user"] as const;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// deno-lint-ignore no-explicit-any
type Body = Record<string, any>;

function str(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  const t = v.trim();
  return t.length ? t : undefined;
}

function requireUuid(v: unknown, field: string): string {
  if (typeof v !== "string" || !UUID_RE.test(v)) {
    throw new HttpError(400, `Campo '${field}' inválido`);
  }
  return v;
}

function validatePassword(p: unknown): string {
  if (typeof p !== "string" || p.length < 8) {
    throw new HttpError(400, "A senha deve ter pelo menos 8 caracteres");
  }
  return p;
}

// ---------------------------------------------------------------------
// Ações
// ---------------------------------------------------------------------

async function createCompanyUser(admin: SupabaseClient, body: Body) {
  const u = body.user ?? {};
  const email = str(u.email)?.toLowerCase();
  if (!email || !EMAIL_RE.test(email)) throw new HttpError(400, "E-mail inválido");
  const password = validatePassword(u.password);
  const fullName = str(u.full_name) ?? null;
  const role = u.role ?? "company_user";
  if (!COMPANY_ROLES.includes(role)) {
    throw new HttpError(400, "Papel inválido (use company_admin ou company_user)");
  }

  let companyId: string;
  let createdCompanyId: string | null = null;
  let createdUserId: string | null = null;

  try {
    // 1) Empresa: existente ou nova
    if (body.company_id) {
      companyId = requireUuid(body.company_id, "company_id");
      const { data, error } = await admin
        .from("companies").select("id").eq("id", companyId).maybeSingle();
      if (error) throw new HttpError(500, error.message);
      if (!data) throw new HttpError(404, "Empresa não encontrada");
    } else {
      const c = body.company ?? {};
      const name = str(c.name);
      if (!name) throw new HttpError(400, "Informe company_id ou company.name");
      const { data, error } = await admin
        .from("companies")
        .insert({
          name,
          document: str(c.document) ?? null,
          email: str(c.email) ?? null,
          phone: str(c.phone) ?? null,
        })
        .select("id")
        .single();
      if (error) throw new HttpError(500, `Erro ao criar empresa: ${error.message}`);
      companyId = data.id;
      createdCompanyId = data.id;
    }

    // 2) Usuário no Auth (o trigger handle_new_user cria o profile)
    const { data: created, error: authErr } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      // user_metadata é editável pelo próprio usuário: só o nome vai nele.
      // Empresa e papel ficam em app_metadata (só o service role grava).
      user_metadata: { full_name: fullName },
      app_metadata: { company_id: companyId, role },
    });
    if (authErr || !created?.user) {
      const msg = authErr?.message ?? "Erro ao criar usuário";
      const already = /already|registered|exists/i.test(msg);
      throw new HttpError(already ? 409 : 400, already ? "E-mail já cadastrado" : msg);
    }
    createdUserId = created.user.id;

    // 3) Garante o profile com os dados corretos (independe do trigger)
    const { error: profErr } = await admin.from("profiles").upsert(
      {
        id: createdUserId,
        company_id: companyId,
        full_name: fullName,
        email,
        role,
        active: true,
      },
      { onConflict: "id" },
    );
    if (profErr) throw new HttpError(500, `Erro ao criar perfil: ${profErr.message}`);

    return { company_id: companyId, user_id: createdUserId };
  } catch (err) {
    // Rollback
    if (createdUserId) {
      const { error } = await admin.auth.admin.deleteUser(createdUserId);
      if (error) console.error("rollback deleteUser falhou:", error.message);
    }
    if (createdCompanyId) {
      const { error } = await admin.from("companies").delete().eq("id", createdCompanyId);
      if (error) console.error("rollback delete company falhou:", error.message);
    }
    throw err;
  }
}

async function listUsers(admin: SupabaseClient) {
  const { data, error } = await admin
    .from("profiles")
    .select("id, company_id, full_name, email, role, active, created_at, company:companies(id, name, document, email, phone, active, created_at)")
    .order("created_at", { ascending: false });
  if (error) throw new HttpError(500, error.message);
  return { users: data ?? [] };
}

async function updateUser(admin: SupabaseClient, body: Body, callerId: string) {
  const userId = requireUuid(body.user_id, "user_id");

  const { data: current, error: curErr } = await admin
    .from("profiles").select("*").eq("id", userId).maybeSingle();
  if (curErr) throw new HttpError(500, curErr.message);
  if (!current) throw new HttpError(404, "Usuário não encontrado");

  const patch: Record<string, unknown> = {};
  if (body.full_name !== undefined) patch.full_name = str(body.full_name) ?? null;
  if (body.role !== undefined) {
    if (!ALL_ROLES.includes(body.role)) throw new HttpError(400, "Papel inválido");
    if (userId === callerId && body.role !== "admin") {
      throw new HttpError(400, "Você não pode remover o próprio acesso de administrador");
    }
    patch.role = body.role;
  }
  if (body.active !== undefined) {
    if (typeof body.active !== "boolean") throw new HttpError(400, "Campo 'active' inválido");
    if (userId === callerId && body.active === false) {
      throw new HttpError(400, "Você não pode desativar o próprio usuário");
    }
    patch.active = body.active;
  }
  if (body.company_id !== undefined) {
    if (body.company_id === null) {
      patch.company_id = null;
    } else {
      const cid = requireUuid(body.company_id, "company_id");
      const { data: comp } = await admin.from("companies").select("id").eq("id", cid).maybeSingle();
      if (!comp) throw new HttpError(404, "Empresa não encontrada");
      patch.company_id = cid;
    }
  }

  // Auth: senha, metadata e bloqueio de login para usuário inativo
  const authPatch: Record<string, unknown> = {};
  if (body.password !== undefined && body.password !== null && body.password !== "") {
    authPatch.password = validatePassword(body.password);
  }
  if (patch.full_name !== undefined) authPatch.user_metadata = { full_name: patch.full_name };
  if (patch.active !== undefined) authPatch.ban_duration = patch.active ? "none" : "876000h";
  if (patch.role !== undefined || patch.company_id !== undefined) {
    authPatch.app_metadata = {
      role: patch.role ?? current.role,
      company_id: patch.company_id !== undefined ? patch.company_id : current.company_id,
    };
  }

  if (Object.keys(authPatch).length) {
    const { error } = await admin.auth.admin.updateUserById(userId, authPatch);
    if (error) throw new HttpError(400, error.message);
  }

  let user = current;
  if (Object.keys(patch).length) {
    const { data, error } = await admin
      .from("profiles").update(patch).eq("id", userId).select("*").single();
    if (error) throw new HttpError(500, error.message);
    user = data;
  }
  return { user };
}

async function deleteUser(admin: SupabaseClient, body: Body, callerId: string) {
  const userId = requireUuid(body.user_id, "user_id");
  if (userId === callerId) throw new HttpError(400, "Você não pode excluir o próprio usuário");
  const { error } = await admin.auth.admin.deleteUser(userId); // profile: on delete cascade
  if (error) {
    const notFound = /not.?found/i.test(error.message);
    throw new HttpError(notFound ? 404 : 400, notFound ? "Usuário não encontrado" : error.message);
  }
  return { success: true };
}

async function setCompanyActive(admin: SupabaseClient, body: Body) {
  const companyId = requireUuid(body.company_id, "company_id");
  if (typeof body.active !== "boolean") throw new HttpError(400, "Campo 'active' inválido");
  const { data, error } = await admin
    .from("companies").update({ active: body.active }).eq("id", companyId).select("*").maybeSingle();
  if (error) throw new HttpError(500, error.message);
  if (!data) throw new HttpError(404, "Empresa não encontrada");
  return { company: data };
}

async function deleteCompany(admin: SupabaseClient, body: Body, callerId: string) {
  const companyId = requireUuid(body.company_id, "company_id");
  const { data: users, error } = await admin
    .from("profiles").select("id").eq("company_id", companyId);
  if (error) throw new HttpError(500, error.message);
  for (const u of users ?? []) {
    if (u.id === callerId) continue;
    const { error: delErr } = await admin.auth.admin.deleteUser(u.id);
    if (delErr) throw new HttpError(500, `Erro ao excluir usuário: ${delErr.message}`);
  }
  const { data, error: compErr } = await admin
    .from("companies").delete().eq("id", companyId).select("id");
  if (compErr) throw new HttpError(500, compErr.message);
  if (!data?.length) throw new HttpError(404, "Empresa não encontrada");
  return { success: true };
}

// ---------------------------------------------------------------------
// Handler
// ---------------------------------------------------------------------
Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Método não permitido" }, 405);

  try {
    const url = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !serviceKey) throw new HttpError(500, "Função mal configurada (variáveis ausentes)");

    const admin = createClient(url, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    // Autenticação do chamador
    const authHeader = req.headers.get("Authorization") ?? "";
    const token = authHeader.replace(/^Bearer\s+/i, "").trim();
    if (!token) throw new HttpError(401, "Não autenticado");
    const { data: userData, error: userErr } = await admin.auth.getUser(token);
    if (userErr || !userData?.user) throw new HttpError(401, "Sessão inválida ou expirada");
    const callerId = userData.user.id;

    // Autorização: somente admin ativo
    const { data: caller, error: callerErr } = await admin
      .from("profiles").select("role, active").eq("id", callerId).maybeSingle();
    if (callerErr) throw new HttpError(500, callerErr.message);
    if (!caller || caller.role !== "admin" || !caller.active) {
      throw new HttpError(403, "Acesso restrito ao administrador");
    }

    let body: Body;
    try {
      body = await req.json();
    } catch {
      throw new HttpError(400, "JSON inválido");
    }
    if (!body || typeof body !== "object") throw new HttpError(400, "JSON inválido");

    let result: unknown;
    switch (body.action) {
      case "create_company_user":
        result = await createCompanyUser(admin, body);
        break;
      case "list_users":
        result = await listUsers(admin);
        break;
      case "update_user":
        result = await updateUser(admin, body, callerId);
        break;
      case "delete_user":
        result = await deleteUser(admin, body, callerId);
        break;
      case "set_company_active":
        result = await setCompanyActive(admin, body);
        break;
      case "delete_company":
        result = await deleteCompany(admin, body, callerId);
        break;
      default:
        throw new HttpError(400, `Ação inválida: ${String(body.action)}`);
    }
    return json(result, 200);
  } catch (err) {
    if (err instanceof HttpError) return json({ error: err.message }, err.status);
    console.error(err);
    return json({ error: "Erro interno ao processar a solicitação" }, 500);
  }
});
