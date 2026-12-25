import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, isSessionToken } from "./lib/session-cookie";

const RETRY = "start";

/**
 * Gives a new browser its own private workspace. The client's pay page needs none.
 * The cookie is set with a redirect, so only a browser that sends it back reaches a page that stores data.
 * Crawlers do not keep cookies, and would otherwise create a workspace with every request.
 */
export function proxy(request: NextRequest) {
  const url = request.nextUrl.clone();
  const retried = url.searchParams.has(RETRY);
  if (request.method !== "GET" && request.method !== "HEAD") return NextResponse.next();

  if (isSessionToken(request.cookies.get(SESSION_COOKIE)?.value)) {
    if (!retried) return NextResponse.next();
    url.searchParams.delete(RETRY);
    return NextResponse.redirect(url);
  }
  if (retried) return NextResponse.rewrite(new URL("/no-cookies", request.url));

  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const token = btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace("=", "");
  url.searchParams.set(RETRY, "1");
  const response = NextResponse.redirect(url);
  response.cookies.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: request.nextUrl.protocol === "https:",
    maxAge: 60 * 60 * 24 * 90,
  });
  return response;
}

export const config = { matcher: ["/", "/invoices/:path*"] };
