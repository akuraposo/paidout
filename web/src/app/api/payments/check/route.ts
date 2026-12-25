import { checkOpenPayments } from "@/lib/server/books";
import { getDb } from "@/lib/server/db";
import { getWorkspaceId } from "@/lib/server/session";

/**
 * Called by the dashboard. Not a server action, because those run one after another in a browser:
 * a slow answer from Solana would hold up every button.
 */
export async function POST() {
  const workspaceId = await getWorkspaceId();
  if (!workspaceId) return new Response("No session", { status: 401 });
  return Response.json(await checkOpenPayments(await getDb(), workspaceId));
}
