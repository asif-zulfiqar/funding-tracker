// The email status of investors: a bar and its numbers. Each part opens or filters the list.

import Link from "next/link";
import type { ReactNode } from "react";
import { EMAIL_STATUSES } from "@/lib/database/lists";

export function Status({ value }: { value: string }) {
  return <span className="status"><i className="dot" data-status={value} aria-hidden />{value}</span>;
}

/** Either a link, or a button that is pressed while its status is chosen. */
export type MeterAction = { href: (status: string) => string } | { chosen: readonly string[]; onChoose: (status: string) => void };

function Part({ status, action, children, ...rest }: { status: string; action: MeterAction; children?: ReactNode; className?: string; style?: React.CSSProperties; "aria-label"?: string; "data-status"?: string }) {
  if ("href" in action) return <Link href={action.href(status)} {...rest}>{children}</Link>;
  return <button type="button" aria-pressed={action.chosen.includes(status)} onClick={() => action.onChoose(status)} {...rest}>{children}</button>;
}

export function StatusMeter({ counts, action }: { counts: Readonly<Record<string, number>>; action: MeterAction }) {
  // Invalid only when there is one.
  const shown = EMAIL_STATUSES.map((status) => ({ status, n: counts[status] ?? 0 })).filter((s) => s.status !== "Invalid" || s.n > 0);
  const text = (n: number) => n.toLocaleString("en-US");
  return (
    <div role="group" aria-label="Email status" className="meter">
      <div className="bar">
        {shown.filter((s) => s.n > 0).map((s) => <Part key={s.status} status={s.status} action={action} style={{ flex: s.n }} data-status={s.status} aria-label={`${s.status}: ${text(s.n)}`} />)}
      </div>
      <div className="key">
        {shown.map((s) => <Part key={s.status} status={s.status} action={action}><i className="dot" data-status={s.status} aria-hidden /><b>{text(s.n)}</b>{s.status}</Part>)}
      </div>
    </div>
  );
}
