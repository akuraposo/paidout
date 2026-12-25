import Link from "next/link";
import type { ReactNode } from "react";
import type { Invoice } from "@/lib/domain";

const button =
  "focus-ring inline-flex h-[52px] cursor-pointer items-center justify-center rounded-full px-7 font-medium whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-40";
export const primaryButton = `${button} bg-ink text-panel`;
export const secondaryButton = `${button} border border-hairline bg-panel text-ink`;
export const textButton =
  "focus-ring inline-flex min-h-11 cursor-pointer items-center rounded-control font-medium underline-offset-4 hover:underline";

export function Page({ children, narrow }: { children: ReactNode; narrow?: boolean }) {
  return (
    <div
      className={`mx-auto flex min-h-screen w-full flex-col gap-6 px-4 py-6 break-words ${narrow ? "max-w-[420px]" : "max-w-[1200px] md:gap-8 md:px-8 md:py-8"}`}
    >
      {children}
    </div>
  );
}

export function Wordmark({ link = true }: { link?: boolean }) {
  const style = "inline-flex min-h-11 items-center text-panel-title tracking-tight";
  if (!link) return <span className={style}>PaidOut</span>;
  return (
    <Link href="/" className={`focus-ring rounded-control ${style}`}>
      PaidOut
    </Link>
  );
}

export function PageTitle({ children, narrow }: { children: ReactNode; narrow?: boolean }) {
  return (
    <h1 className={`text-page-title-mobile text-balance ${narrow ? "" : "md:text-page-title"}`}>
      {children}
    </h1>
  );
}

/** A whole page with one message and the way back. */
export function Message({ title, text }: { title: string; text: string }) {
  return (
    <Page narrow>
      <header>
        <Wordmark />
      </header>
      <main className="flex flex-col gap-4">
        <PageTitle narrow>{title}</PageTitle>
        <p className="text-muted-ink">{text}</p>
        <Link href="/" className={secondaryButton}>
          Back to dashboard
        </Link>
      </main>
    </Page>
  );
}

export function Panel({
  children,
  title,
  id,
  className = "",
  narrow,
}: {
  children: ReactNode;
  title?: string;
  id?: string;
  className?: string;
  narrow?: boolean;
}) {
  return (
    <section
      id={id}
      className={`flex min-w-0 scroll-mt-4 flex-col gap-5 rounded-panel bg-panel p-5 ${narrow ? "" : "md:gap-6 md:p-7"} ${className}`}
    >
      {title && <h2 className="text-panel-title">{title}</h2>}
      {children}
    </section>
  );
}

export function Row({ label, value, strong }: { label: string; value: ReactNode; strong?: boolean }) {
  return (
    <div
      className={`flex items-baseline justify-between gap-4 py-3 first:pt-0 last:pb-0 ${strong ? "font-medium" : ""}`}
    >
      <dt className={strong ? "" : "text-muted-ink"}>{label}</dt>
      <dd className="shrink-0 text-right tabular-nums">{value}</dd>
    </div>
  );
}

const statusText = { draft: "Draft", waiting: "Waiting for payment", paid: "Paid", cancelled: "Cancelled" };

export function Status({ status }: { status: Invoice["status"] }) {
  const color = status === "paid" ? "bg-paid-green-bg text-paid-green" : "bg-waiting-bg text-ink";
  return (
    <span className={`inline-flex rounded-full px-3 py-1 text-helper whitespace-nowrap ${color}`}>
      {statusText[status]}
    </span>
  );
}

export function SampleNote({ children }: { children?: ReactNode }) {
  return (
    <footer className="mt-auto flex flex-wrap items-center gap-x-4 pt-4 text-helper text-muted-ink print:hidden">
      <p>Sandbox demo. The sample people are fictional and no real money moves.</p>
      {children}
    </footer>
  );
}

export function MissingInvoice() {
  return (
    <Panel title="Invoice not found" narrow>
      <p className="text-muted-ink">
        The link may be incomplete, or the invoice was deleted. Ask the sender for a new link.
      </p>
    </Panel>
  );
}
