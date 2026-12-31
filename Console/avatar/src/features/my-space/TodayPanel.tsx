import { Link } from "react-router-dom";
import { useId } from "react";
import { FilePenLine, ReceiptText, Sun } from "lucide-react";
import dayjs from "dayjs";
import { useTransactionsQuery } from "@gemsforge/engine/data/lifeQueries";
import { usePagesQuery } from "@gemsforge/engine/data/workflowQueries";
import { QueryFeedback } from "@gemsforge/engine/components/QueryFeedback";
import { useNow } from "@gemsforge/engine/hooks/useNow";
import { formatRecordNumber } from "@gemsforge/engine/table-kit/numberFormatters";

const maximumItems = 5;

function MoreLink({ count, to, children }: { count: number; to: string; children: string }) {
  return count > maximumItems ? <Link to={to}>{`${children} (${count})`}</Link> : null;
}

/**
 * Today's records, read through the same query hooks as the Workspace, so nothing is copied (#630).
 * Amounts are what was logged; nothing here is scored or estimated.
 */
export function TodayPanel() {
  const id = useId();
  const now = useNow();
  const transactions = useTransactionsQuery(true);
  const pages = usePagesQuery({ kind: "roots" });
  const today = now.format("YYYY-MM-DD");
  const spending = transactions.data?.filter((record) => record.transactionDate?.slice(0, 10) === today);
  const edited = pages.data?.filter((page) => page.updatedAt && dayjs(page.updatedAt).isSame(now, "day"));

  return (
    <section className="gem-room-panel is-open" aria-labelledby={`${id}-today`}>
      <h2 id={`${id}-today`}>
        <Sun size={18} aria-hidden="true" />
        Today
      </h2>
      <section aria-labelledby={`${id}-spending`}>
        <h3 id={`${id}-spending`}>
          <ReceiptText size={18} aria-hidden="true" />
          Spending
        </h3>
        <QueryFeedback query={transactions} />
        {spending && spending.length === 0 ? <p>Nothing logged today.</p> : null}
        {spending && spending.length > 0 ? (
          <ul>
            {spending.slice(0, maximumItems).map((record) => (
              <li key={record.id}>
                <Link to={`/transactions/record/${encodeURIComponent(record.id)}`}>{record.item}</Link>
                {record.total === null ? null : (
                  <span>
                    {formatRecordNumber(record.total, "currency")} <span className="gem-room-source">you logged</span>
                  </span>
                )}
              </li>
            ))}
          </ul>
        ) : null}
        <MoreLink count={spending?.length ?? 0} to="/transactions">
          See all spending
        </MoreLink>
      </section>
      <section aria-labelledby={`${id}-pages`}>
        <h3 id={`${id}-pages`}>
          <FilePenLine size={18} aria-hidden="true" />
          Top-level pages you edited
        </h3>
        <QueryFeedback query={pages} />
        {edited && edited.length === 0 ? <p>No edits today.</p> : null}
        {edited && edited.length > 0 ? (
          <ul>
            {edited.slice(0, maximumItems).map((page) => (
              <li key={page.id}>
                <Link to={`/forgekeeper/${page.id}/children`}>{page.title}</Link>
              </li>
            ))}
          </ul>
        ) : null}
        <MoreLink count={edited?.length ?? 0} to="/forgekeeper">
          See all pages
        </MoreLink>
      </section>
    </section>
  );
}
