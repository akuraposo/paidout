import { advanceTopUp, findInvoiceByPayment } from "@/lib/server/books";
import { getDb } from "@/lib/server/db";
import { isVibedSignature } from "@/lib/server/vibed";

/**
 * Vibed calls this when a top-up finishes. The event is only a hint to look again: the result is read
 * from the API and booked once, so repeated or out-of-order events change nothing.
 */
export async function POST(request: Request) {
  const secret = process.env.VIBED_WEBHOOK_SECRET;
  if (!secret) return new Response("Webhook secret is not set", { status: 503 });
  const body = await request.text();
  if (!isVibedSignature(body, request.headers.get("x-vibed-signature"), secret))
    return new Response("Wrong signature", { status: 401 });

  let paymentId: unknown;
  try {
    paymentId = JSON.parse(body)?.data?.payment?.id;
  } catch {
    return new Response("Not JSON", { status: 400 });
  }
  if (typeof paymentId === "string") {
    const db = await getDb();
    const invoiceId = await findInvoiceByPayment(db, paymentId);
    if (invoiceId) await advanceTopUp(db, invoiceId);
  }
  return new Response("ok");
}
