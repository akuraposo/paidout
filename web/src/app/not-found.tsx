import type { Metadata } from "next";
import { Message } from "@/components/ui";

export const metadata: Metadata = { title: "Page not found" };

export default function NotFound() {
  return <Message title="This page does not exist" text="Check the address, or go back to your dashboard." />;
}
