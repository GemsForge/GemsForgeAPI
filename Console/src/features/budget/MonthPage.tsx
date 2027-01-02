import { useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";
import { GemButton } from "@gemsforge/ui-tamagui";
import { APIError } from "@gemsforge/engine/api";
import { presentError } from "@gemsforge/engine/components/errorPresentation";
import { addMonths, formatDay, isDay, today } from "@gemsforge/engine/table-kit";

/** What the Budget (#846) and Accounts (#859) pages share: a month in the address, and a line that says what was saved. */

/** The month in `?month=YYYY-MM`. Without one, or with a wrong one, this month. */
export function useMonthParam() {
  const [params] = useSearchParams();
  const thisMonth = today().slice(0, 7);
  const asked = params.get("month");
  return { thisMonth, month: asked && isDay(`${asked}-01`) ? asked : thisMonth };
}

/** The API's own reason says what to fix, such as a database that needs its update. */
export function messageFor(error: unknown) {
  return error instanceof APIError && (error.status === 503 || (error.status >= 400 && error.status < 500))
    ? error.message
    : presentError(error).message;
}

export type Run = (success: string, action: () => Promise<unknown>) => Promise<boolean>;
type Status = { message: string; error?: boolean } | null;

/** Runs a save and says how it went. */
export function useStatus() {
  const [status, setStatus] = useState<Status>(null);
  const run: Run = async (success, action) => {
    try {
      await action();
      setStatus({ message: success });
      return true;
    } catch (error) {
      setStatus({ message: messageFor(error), error: true });
      return false;
    }
  };
  return { status, run, clear: () => setStatus(null) };
}

/** Both regions stay in the page so screen readers announce each change. */
export function StatusLines({ status }: { status: Status }) {
  return (
    <>
      <p className="life-areas-status" role="status">
        {status && !status.error ? status.message : ""}
      </p>
      <p className="life-areas-status is-error" role="alert">
        {status?.error ? status.message : ""}
      </p>
    </>
  );
}

export function MonthNav({
  month,
  thisMonth,
  onOpen,
  children,
}: {
  month: string;
  thisMonth: string;
  onOpen: (month: string) => void;
  children?: ReactNode;
}) {
  const step = (months: number) => onOpen(addMonths(`${month}-01`, months).slice(0, 7));
  return (
    <nav className="budget-months" aria-label="Month">
      <GemButton variant="quiet" tone="secondary" aria-label="Previous month" onClick={() => step(-1)}>
        <ChevronLeft size={18} className="budget-icon" aria-hidden />
      </GemButton>
      <h2 className="budget-month" aria-live="polite">
        {formatDay(`${month}-01`, { month: "long", year: "numeric" })}
      </h2>
      <GemButton variant="quiet" tone="secondary" aria-label="Next month" onClick={() => step(1)}>
        <ChevronRight size={18} className="budget-icon" aria-hidden />
      </GemButton>
      {month !== thisMonth ? (
        <GemButton variant="quiet" tone="secondary" onClick={() => onOpen(thisMonth)}>
          This month
        </GemButton>
      ) : null}
      {children}
    </nav>
  );
}

export const needsUpdate = (error: unknown) => error instanceof APIError && error.status === 503;

export function NeedsUpdate({ error }: { error: unknown }) {
  return (
    <section className="wireframe-empty-state">
      <strong>Your database needs its update</strong>
      <p>
        {messageFor(error)} <Link to="/local-databases">Open Local Databases</Link>
      </p>
    </section>
  );
}
