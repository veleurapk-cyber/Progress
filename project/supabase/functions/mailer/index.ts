// veleura edge function: mailer (deploy marker)
// Mailer — delivers pending notification emails via Resend.
// POST /mailer  { action: "flush" }  (internal call from checkout or cron)
// Uses the RESEND_API_KEY secret. If the key is not configured, pending
// emails are marked failed with a clear reason (visible in admin Email Logs).
// Duplicate prevention: unique dedupe_key on email_logs + status transitions.
import { adminClient } from "./_lib/db.ts";
import { options, json, err, fail } from "./_lib/http.ts";

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return options();
  if (req.method !== "POST") return err("Method not allowed", 405);

  try {
    const supabase = adminClient();
    const apiKey = Deno.env.get("RESEND_API_KEY");
    const fromAddress = Deno.env.get("EMAIL_FROM_ADDRESS") ?? "VELEURA <onboarding@resend.dev>";

    const { data: pending, error } = await supabase
      .from("email_logs")
      .select("id,kind,recipient,subject,order_id,retry_count,dedupe_key")
      .eq("status", "pending")
      .order("created_at")
      .limit(20);
    if (error) throw error;
    if (!pending || pending.length === 0) return json({ sent: 0, skipped: 0, reason: apiKey ? null : "RESEND_API_KEY not configured" });

    let sent = 0;
    let skipped = 0;

    for (const log of pending) {
      if (!apiKey) {
        await supabase.from("email_logs").update({
          status: "failed",
          error_message: "Email provider not configured: RESEND_API_KEY secret missing",
        }).eq("id", log.id);
        skipped++;
        continue;
      }
      // load order data for the body
      let html = "";
      if (log.order_id) {
        const [{ data: order }, { data: items }] = await Promise.all([
          supabase.from("orders").select("order_number,subtotal_pkr,shipping_fee_pkr,total_pkr,customer_name,customer_phone,address_city").eq("id", log.order_id).maybeSingle(),
          supabase.from("order_items").select("product_name,quantity,line_total_pkr").eq("order_id", log.order_id),
        ]);
        if (order) {
          if (log.kind === "owner_new_order") {
            const rows = (items ?? []).map((i) =>
              `<tr><td style="padding:6px 12px">${i.product_name} × ${i.quantity}</td><td style="padding:6px 12px;text-align:right">Rs ${Number(i.line_total_pkr).toLocaleString()}</td></tr>`).join("");
            html = `<div style="font-family:Arial,sans-serif">
              <h2 style="letter-spacing:2px">VELEURA — New Order</h2>
              <p><strong>${order.order_number}</strong> (Cash on Delivery)</p>
              <p>Customer: ${order.customer_name} — ${order.customer_phone}<br/>City: ${order.address_city}</p>
              <table style="width:100%;border-collapse:collapse">${rows}
              <tr><td style="padding:6px 12px">Shipping</td><td style="padding:6px 12px;text-align:right">${Number(order.shipping_fee_pkr) === 0 ? "Free" : `Rs ${Number(order.shipping_fee_pkr).toLocaleString()}`}</td></tr>
              <tr><td style="padding:6px 12px;border-top:1px solid #eee"><strong>Total payable</strong></td><td style="padding:6px 12px;border-top:1px solid #eee;text-align:right"><strong>Rs ${Number(order.total_pkr).toLocaleString()}</strong></td></tr></table>
              <p style="color:#666;font-size:12px">Manage this order in the VELEURA owner dashboard.</p></div>`;
          } else {
            const rows = (items ?? []).map((i) =>
              `<tr><td style="padding:6px 12px">${i.product_name} × ${i.quantity}</td><td style="padding:6px 12px;text-align:right">Rs ${Number(i.line_total_pkr).toLocaleString()}</td></tr>`).join("");
            html = `<div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto">
              <h2 style="letter-spacing:2px">VELEURA</h2>
              <p>Thank you${order.customer_name ? `, ${order.customer_name}` : ""}. Your order has been received.</p>
              <p><strong>Order ${order.order_number}</strong> — Cash on Delivery</p>
              <table style="width:100%;border-collapse:collapse">${rows}
              <tr><td style="padding:6px 12px">Shipping</td><td style="padding:6px 12px;text-align:right">${Number(order.shipping_fee_pkr) === 0 ? "Free" : `Rs ${Number(order.shipping_fee_pkr).toLocaleString()}`}</td></tr>
              <tr><td style="padding:6px 12px;border-top:1px solid #eee"><strong>Total payable</strong></td><td style="padding:6px 12px;border-top:1px solid #eee;text-align:right"><strong>Rs ${Number(order.total_pkr).toLocaleString()}</strong></td></tr></table>
              <p style="color:#666;font-size:12px">You will pay this amount in cash when your order is delivered.</p></div>`;
          }
        }
      }
      if (!html) html = `<p>${log.subject ?? "VELEURA notification"}</p>`;

      const resendRes = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          from: fromAddress,
          to: [log.recipient],
          subject: log.subject ?? "VELEURA notification",
          html,
        }),
      });

      if (resendRes.ok) {
        const payload = await resendRes.json().catch(() => ({}));
        await supabase.from("email_logs").update({
          status: "sent",
          sent_at: new Date().toISOString(),
          provider_message_id: payload?.id ?? null,
          error_message: null,
        }).eq("id", log.id);
        sent++;
      } else {
        const errText = await resendRes.text().catch(() => "Unknown provider error");
        const retries = (log.retry_count ?? 0) + 1;
        await supabase.from("email_logs").update({
          status: retries >= 3 ? "failed" : "pending",
          retry_count: retries,
          error_message: errText.slice(0, 500),
        }).eq("id", log.id);
        skipped++;
      }
    }

    return json({ sent, skipped });
  } catch (e) {
    return fail(e);
  }
});
