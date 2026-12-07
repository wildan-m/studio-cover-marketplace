import Link from "next/link";
import type { ReactNode } from "react";
import { sentenceCase } from "@/lib/format";

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-stone-900">{title}</h1>
        {subtitle ? <p className="mt-1 text-sm text-stone-600">{subtitle}</p> : null}
      </div>
      {actions}
    </div>
  );
}

export function Card({ title, subtitle, actions, children, className = "" }: { title?: string; subtitle?: string; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-xl border border-stone-200 bg-white p-5 shadow-sm ${className}`}>
      {title ? (
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-stone-900">{title}</h2>
            {subtitle ? <p className="mt-0.5 text-sm text-stone-500">{subtitle}</p> : null}
          </div>
          {actions}
        </div>
      ) : null}
      {children}
    </section>
  );
}

const TONES: Record<string, string> = {
  green: "bg-emerald-50 text-emerald-800 ring-emerald-200",
  amber: "bg-amber-50 text-amber-800 ring-amber-200",
  red: "bg-rose-50 text-rose-800 ring-rose-200",
  blue: "bg-sky-50 text-sky-800 ring-sky-200",
  gray: "bg-stone-100 text-stone-700 ring-stone-200",
  violet: "bg-violet-50 text-violet-800 ring-violet-200",
};

const STATUS_TONE: Record<string, keyof typeof TONES> = {
  open: "blue", matched: "violet", closed: "gray", cancelled: "gray",
  pending: "amber", accepted: "green", declined: "gray", withdrawn: "gray",
  awaiting_payment: "amber", funds_held: "blue", taught: "violet", paid_out: "green",
  cancelled_refunded: "gray", cancelled_late: "amber", reversed: "red",
  received: "blue", agreement_sent: "amber", agreement_signed: "violet", approved: "green", rejected: "gray",
  processed: "green", duplicate: "gray", ignored: "gray", rejected_signature: "red", failed: "red",
  captured: "blue", sent: "green", queued: "amber",
  charge: "blue", refund: "amber", transfer: "green", transfer_reversal: "red", platform_fee: "violet",
  completed: "green",
};

export function Badge({ status, label, tone }: { status?: string; label?: string; tone?: keyof typeof TONES }) {
  const key = tone ?? (status ? (STATUS_TONE[status] ?? "gray") : "gray");
  const text = label ?? (status ? sentenceCase(status) : "");
  return <span className={`inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${TONES[key]}`}>{text}</span>;
}

export function Button({ children, variant = "primary", name, value, formAction }: { children: ReactNode; variant?: "primary" | "secondary" | "danger"; name?: string; value?: string; formAction?: (formData: FormData) => void | Promise<void> }) {
  const styles = {
    primary: "bg-brand-600 text-white hover:bg-brand-700",
    secondary: "bg-white text-stone-800 ring-1 ring-inset ring-stone-300 hover:bg-stone-50",
    danger: "bg-white text-rose-700 ring-1 ring-inset ring-rose-300 hover:bg-rose-50",
  }[variant];
  return (
    <button type="submit" name={name} value={value} formAction={formAction} className={`inline-flex items-center justify-center rounded-lg px-3 py-1.5 text-sm font-medium shadow-sm transition ${styles}`}>
      {children}
    </button>
  );
}

export function LinkButton({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="inline-flex items-center rounded-lg bg-white px-3 py-1.5 text-sm font-medium text-stone-800 shadow-sm ring-1 ring-inset ring-stone-300 hover:bg-stone-50">
      {children}
    </Link>
  );
}

export function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <div className="rounded-xl border border-stone-200 bg-white p-4 shadow-sm">
      <div className="text-xs font-medium uppercase tracking-wide text-stone-500">{label}</div>
      <div className="mt-1 text-2xl font-semibold text-stone-900">{value}</div>
      {hint ? <div className="mt-1 text-xs text-stone-500">{hint}</div> : null}
    </div>
  );
}

export function Notice({ notice, error }: { notice?: string; error?: string }) {
  if (!notice && !error) return null;
  return (
    <div className={`mb-5 rounded-lg px-4 py-3 text-sm ring-1 ring-inset ${error ? "bg-rose-50 text-rose-800 ring-rose-200" : "bg-emerald-50 text-emerald-800 ring-emerald-200"}`}>
      {error ?? notice}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="rounded-lg border border-dashed border-stone-300 px-4 py-6 text-center text-sm text-stone-500">{children}</p>;
}

export const inputClass = "w-full rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-sm shadow-sm focus:border-brand-600 focus:outline-none";
export const th = "px-3 py-2 text-left text-xs font-semibold uppercase tracking-wide text-stone-500";
export const td = "px-3 py-2 align-top text-sm text-stone-800";

export function SimulatorBanner({ children }: { children: ReactNode }) {
  return (
    <div className="mb-6 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
      <strong className="font-semibold">Local simulator.</strong> {children}
    </div>
  );
}
