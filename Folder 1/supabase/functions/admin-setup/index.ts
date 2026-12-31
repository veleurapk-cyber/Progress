// veleura edge function: admin-setup (deploy marker)
// One-time owner bootstrap. Creates the first admin account.
// Refuses to run once any admin already exists (locked permanently).
// POST /admin-setup  { email, password }
import { createClient } from "npm:@supabase/supabase-js@2";
import { options, json, err, fail, readJson } from "./_lib/http.ts";

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return options();
  if (req.method !== "POST") return err("Method not allowed", 405);
  try {
    const body = await readJson(req);
    const email = String(body.email ?? "").trim().toLowerCase();
    const password = String(body.password ?? "");
    if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return err("A valid email is required");
    if (password.length < 10) return err("Password must be at least 10 characters");

    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
      { auth: { persistSession: false } }
    );

    // lock after the first owner exists: list users with role=admin via page scan
    const { data: existing, error: listErr } = await supabase.auth.admin.listUsers({ perPage: 200, page: 1 });
    if (listErr) return err("Could not verify existing accounts", 500);
    const anyAdmin = (existing?.users ?? []).some((u) => u.app_metadata?.role === "admin");
    if (anyAdmin) return err("Owner account already exists. Sign in at /admin.", 403);

    const { data: created, error: createErr } = await supabase.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      app_metadata: { role: "admin" },
    });
    if (createErr) return err(createErr.message, 400);

    return json({ ok: true, user_id: created.user?.id, message: "Owner account created. Sign in at /admin." }, 201);
  } catch (e) {
    return fail(e);
  }
});
