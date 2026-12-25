import type { Metadata } from "next";
import { Message } from "@/components/ui";

export const metadata: Metadata = { title: "Cookies are off", robots: { index: false } };

/** src/proxy.ts shows this at the address the visitor asked for. */
export default function NoCookiesPage() {
  return (
    <Message
      title="Turn on cookies to use PaidOut"
      text="A cookie keeps your invoices private to this browser. Allow cookies for this site, then open the dashboard again."
    />
  );
}
