import { Link } from "react-router-dom";
import dayjs from "dayjs";
import { QueryFeedback } from "@gemsforge/engine/components/QueryFeedback";
import {
  useRecentWellnessQuery,
  useWellnessDayQuery,
  useWellnessTargetsQuery,
} from "@gemsforge/engine/data/wellnessQueries";
import { useSchemaPageTablesQuery } from "@gemsforge/engine/data/workflowQueries";
import { useNow } from "@gemsforge/engine/hooks/useNow";
import { formatRecordNumber } from "@gemsforge/engine/table-kit/numberFormatters";
import { WellnessForm } from "./WellnessForm";
import {
  hasWellnessColumns,
  sameUnit,
  sourceLabels,
  todayMeasures,
  wellnessTable,
  type TodayMeasure,
  type WellnessSource,
} from "@gemsforge/engine/features/health/wellnessLog";
import { WellnessSetup } from "./WellnessSetup";

/** Health and Wellness (#633): what was logged and what was aimed for, each number with its source. */
export function HealthWellnessPage() {
  const tables = useSchemaPageTablesQuery();
  const isLog = ({ name }: { name: string }) => name === wellnessTable;
  const opened = tables.data?.tables.find(isLog);
  const existing = opened ?? tables.data?.availableTables.find(isLog);

  return (
    <div className="gem-room-page">
      <div className="content-heading">
        <div>
          <h2>Health and Wellness</h2>
          <p className="muted">What you logged and the targets you set. Nothing here is scored or medical advice.</p>
        </div>
        <Link className="secondary-button" to="/my-space">
          Back to My Space
        </Link>
      </div>
      <div className={existing && opened ? "gem-room gem-health" : "gem-room"}>
        {!tables.data ? (
          <div className="gem-room-panel">
            <QueryFeedback query={tables} />
          </div>
        ) : existing && !hasWellnessColumns(existing) ? (
          <div className="gem-room-panel" role="alert">
            <p>
              Your {wellnessTable} table doesn&apos;t have the columns this screen needs: EntryDate, Quantity, Unit and
              Source. Nothing was changed.
            </p>
          </div>
        ) : opened ? (
          <WellnessLog />
        ) : (
          <WellnessSetup exists={Boolean(existing)} />
        )}
      </div>
    </div>
  );
}

const Source = ({ source }: { source: WellnessSource }) => (
  <span className="gem-room-source">{sourceLabels[source]}</span>
);

function WellnessLog() {
  const today = useNow().format("YYYY-MM-DD");
  const day = useWellnessDayQuery(today);
  const targets = useWellnessTargetsQuery();
  const recent = useRecentWellnessQuery();
  const measures = day.data && targets.data && todayMeasures(day.data.entries, targets.data.entries, today);
  const known = [...(recent.data?.entries ?? []), ...(targets.data?.entries ?? [])];
  const logPath = `/schema/${wellnessTable}`;

  return (
    <>
      <div className="gem-room-panel">
        <section aria-labelledby="wellness-today">
          <h3 id="wellness-today">Today</h3>
          <QueryFeedback query={day.error ? day : targets} />
          {measures?.length === 0 ? <p>Nothing logged today, and no targets yet.</p> : null}
          <ul className="gem-health-measures">
            {measures?.map((measure) => (
              <Measure key={measure.name} measure={measure} />
            ))}
          </ul>
          {day.data?.more ? <p role="alert">Only 200 of today&apos;s rows were read, so totals are too low.</p> : null}
        </section>
        <section aria-labelledby="wellness-recent">
          <h4 id="wellness-recent">Latest in the log</h4>
          <QueryFeedback query={recent} />
          {recent.data?.entries.length === 0 ? <p>Nothing here yet.</p> : null}
          <ul>
            {recent.data?.entries.map((entry) => (
              <li key={entry.id}>
                <Link to={`${logPath}/record/${encodeURIComponent(entry.id)}`}>
                  {`${entry.name}, ${dayjs(entry.date).format("MMM D")}`}
                </Link>
                <span>
                  {formatRecordNumber(entry.quantity)} {entry.unit} <Source source={entry.source} />
                </span>
              </li>
            ))}
          </ul>
          {recent.data?.incomplete ? (
            <p>Some of the latest rows aren&apos;t shown: they need a date, a number, a unit and a source.</p>
          ) : null}
          <Link to={logPath}>Open the whole log to edit or delete</Link>
        </section>
      </div>
      <div className="gem-room-panel">
        <section className="gem-question" aria-labelledby="wellness-add">
          <h3 id="wellness-add">Add an entry</h3>
          <WellnessForm kind="entry" today={today} known={known} />
        </section>
        {/* Without the saved targets, a second target today would add a row instead of replacing one. */}
        {targets.data ? (
          <section className="gem-question" aria-labelledby="wellness-target">
            <h3 id="wellness-target">Set a target</h3>
            <p className="gem-question-help">Yours to choose and change. It counts from today.</p>
            <WellnessForm kind="target" today={today} known={known} />
          </section>
        ) : null}
      </div>
    </>
  );
}

function Measure({ measure: { name, numbers, target } }: { measure: TodayMeasure }) {
  const otherUnit = target && numbers.length > 0 && !numbers.some(({ unit }) => sameUnit(unit, target.unit));
  return (
    <li>
      <h4>{name}</h4>
      {numbers.length === 0 ? <span>Nothing logged today</span> : null}
      {numbers.map(({ quantity, unit, source, entries }, index) => (
        <span key={index} className="gem-health-number">
          <strong>
            {formatRecordNumber(quantity)} {unit}
          </strong>
          <Source source={source} />
          {entries > 1 ? <span>{entries} entries added up</span> : null}
        </span>
      ))}
      {target ? (
        <span className="gem-health-number">
          <span>
            {formatRecordNumber(target.quantity)} {target.unit}
          </span>
          <Source source="your-target" />
          {otherUnit ? <span>in another unit, so not compared</span> : null}
        </span>
      ) : null}
    </li>
  );
}
