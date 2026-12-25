import "server-only";
import { createHash } from "node:crypto";
import { cookies } from "next/headers";
import { SESSION_COOKIE, isSessionToken } from "../session-cookie";

/**
 * The workspace of this browser. There is no sign-in yet: src/proxy.ts gives every browser its own
 * secret cookie, and the database only knows a hash of it.
 */
export async function getWorkspaceId() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!isSessionToken(token)) return null;
  return createHash("sha256").update(token).digest("hex");
}
