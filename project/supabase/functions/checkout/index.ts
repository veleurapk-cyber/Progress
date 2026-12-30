// veleura edge function: checkout (deploy marker)
// Checkout API — creates COD orders through the transactional database
// function `create_cod_order`, which validates policy acceptance, stock,
// and recalculates all prices server-side. Sends notification emails.
// POST /checkout  { items, customer_name, customer_phone, email_contact,
//   address_line1, address_city, address_postal_code, address_notes,
//   accepted_tos: "true", accepted_privacy: "true", customer_id? }
// Headers: Authorization Bearer <access_token> optional (registered users),
//          Idempotency-Key recommended.
import { adminClient } from "./_lib/db.ts";
import { options, json, err, fail, getUser, readJson } from "./_lib/http.ts";

function clientIp(req: Request): string {
  return (
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    req.headers.get("cf-connecting-ip") ??
    ""
  );
}

function orderEmailHtml(orderNumber: string, name: string, items: { product_name: string; quantity: number; line_total_pkr: number }[], shipping: number, total: number): string {
  const rows = items
    .map((i) => `<tr><td style="padding:6px 12px">${i.product_name} × ${i.quantity}</td><td style="padding:6px 12px;text-align:right">Rs ${Number(i.line_total_pkr).toLocaleString()}</td></tr>`)
    .join("");
  return `<div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto">
    <h2 style="letter-spacing:2px">VELEURA</h2>
    <p>Thank you${name ? `, ${name}` : ""}. Your order has been received.</p>
    <p><strong>Order ${orderNumber}</strong> — Cash on Delivery</p>
    <table style="width:100%;border-collapse:collapse">${rows}
      <tr><td style="padding:6px 12px">Shipping</td><td style="padding:6px 12px;text-align:right">${shipping === 0 ? "Free" : `Rs ${Number(shipping).toLocaleString()}`}</td></tr>
      <tr><td style="padding:6px 12px;border-top:1px solid #eee"><strong>Total payable</strong></td>
      <td style="padding:6px 12px;border-top:1px solid #eee;text-align:right"><strong>Rs ${Number(total).toLocaleString()}</strong></td></tr>
    </table>
    <p style="color:#666;font-size:12px">You will pay this amount in cash when your order is delivered.</p>
  </div>`;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return options();
  if (req.method !== "POST") return err("Method not allowed", 405);

  try {
    const body = await readJson(req);
    const user = await getUser(req);
    const idempotencyKey = req.headers.get("Idempotency-Key") ?? (typeof body.idempotency_key === "string" ? body.idempotency_key : null);

    // If signed in, force customer linkage to the authenticated account so
    // history is permanent; guests omit it.
    const customerId = user ? user.id : null;

    const payload = {
      customer_id: customerId,
      customer_name: body.customer_name,
      customer_phone: body.customer_phone,
      email_contact: body.email_contact ?? user?.email ?? null,
      address_line1: body.address_line1,
      address_city: body.address_city,
      address_postal_code: body.address_postal_code ?? null,
      address_notes: body.address_notes ?? null,
      items: body.items,
      accepted_tos: body.accepted_tos === true ? "true" : "false",
      accepted_privacy: body.accepted_privacy === true ? "true" : "false",
      ip_address: clientIp(req),
      user_agent: req.headers.get("user-agent") ?? "",
      idempotency_key: idempotencyKey,
      discount_pkr: 0,
    };

    const supabase = adminClient();
    const { data: orderResult, error: rpcError } = await supabase.rpc("create_cod_order", { p_payload: payload });
    if (rpcError) return err(rpcError.message, 400);
    if (!orderResult || typeof orderResult !== "object") return err("Order creation failed", 500);
    const result = orderResult as Record<string, unknown>;

    // Fetch created order + items for emails (skip duplicates)
    const duplicate = result.duplicate === true;
    if (!duplicate) {
      const orderId = String(result.order_id);
      const [{ data: order }, { data: items }] = await Promise.all([
        supabase.from("orders").select("order_number,subtotal_pkr,shipping_fee_pkr,total_pkr,customer_name,email_contact").eq("id", orderId).maybeSingle(),
        supabase.from("order_items").select("product_name,quantity,line_total_pkr").eq("order_id", orderId),
      ]);
      if (order) {
        // notification records are written first with dedupe keys, then a
        // delivery worker sends them — duplicate-safe.
        const dedupeBase = `${orderId}`;
        const rows: Record<string, unknown>[] = [];
        const { data: settings } = await supabase.from("store_settings").select("owner_notify_email,email_provider,email_from_name,email_from_address").eq("id", 1).maybeSingle();
        if (settings?.owner_notify_email) {
          rows.push({
            order_id: orderId,
            kind: "owner_new_order",
            recipient: settings.owner_notify_email,
            subject: `New COD order ${order.order_number} — Rs ${Number(order.total_pkr).toLocaleString()}`,
            dedupe_key: `${dedupeBase}:owner`,
            status: "pending",
          });
        }
        const customerEmail = order.email_contact || user?.email;
        if (customerEmail) {
          rows.push({
            order_id: orderId,
            kind: "customer_confirmation",
            recipient: customerEmail,
            subject: `Your VELEURA order ${order.order_number} is confirmed`,
            dedupe_key: `${dedupeBase}:customer`,
            status: "pending",
          });
        }
        if (rows.length) {
          await supabase.from("email_logs").upsert(rows, { onConflict: "dedupe_key", ignoreDuplicates: true });
          // deliver inline (simple, transactional volume is low); failures
          // are recorded and retried by the mailer endpoint.
          await supabase.functions.invoke("mailer", { body: { action: "flush" } }).catch(() => {});
        }
      }
    }

    return json(result, duplicate ? 200 : 201);
  } catch (e) {
    return fail(e);
  }
});
