export const SESSION_COOKIE = "paidout_session";

/** 32 random bytes in base64url. Anything else in the cookie is damaged and gets replaced. */
export function isSessionToken(value: string | undefined): value is string {
  return value !== undefined && /^[\w-]{43}$/.test(value);
}
