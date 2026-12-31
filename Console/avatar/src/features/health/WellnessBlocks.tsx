import { useId, type ReactNode } from "react";
import { Activity, PencilLine, Plus, Target, Watch } from "lucide-react";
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
import { RecordIcon } from "../gem-life/RecordIcon";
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

/** Shows a block once the owner has the log it reads, or what is missing. */
function WithLog({
  children,
  missing,
}: {
  children: ReactNode;
  missing: (log: "none" | "closed" | "unusable") => ReactNode;
}) {
  const tables = useSchemaPageTablesQuery();
  const isLog = ({ name }: { name: string }) => name === wellnessTable;
  const opened = tables.data?.tables.find(isLog);
  const existing = opened ?? tables.data?.availableTables.find(isLog);
  if (!tables.data)
    return (
      <div className="gem-room-panel">
        <QueryFeedback query={tables} />
      </div>
    );
  if (existing && !hasWellnessColumns(existing)) return missing("unusable");
  return opened ? children : missing(existing ? "closed" : "none");
}

/** Health and Wellness (#633): what was logged and what was aimed for, each number with its source. */
export function WellnessTodayBlock() {
  return (
    <WithLog
      missing={(log) =>
        log === "unusable" ? (
          <div className="gem-room-panel" role="alert">
            <p>
              Your {wellnessTable} table doesn&apos;t have the columns this block needs: EntryDate, Quantity, Unit and
              Source. Nothing was changed.
            </p>
          </div>
        ) : (
          <WellnessSetup exists={log === "closed"} />
        )
      }
    >
      <WellnessToday />
    </WithLog>
  );
}

/** Adds an entry to the log, or sets a target. */
export function WellnessAddBlock() {
  return (
    <WithLog
      missing={() => (
        <div className="gem-room-panel">
          <p>You can add entries here once your wellness log is set up.</p>
        </div>
      )}
    >
      <WellnessAdd />
    </WithLog>
  );
}

/** Today's numbers and targets for a room (#836), read from the same log as Health and Wellness. */
export function WellnessNumbersBlock() {
  const id = useId();
  return (
    <section className="gem-room-panel is-open" aria-labelledby={id}>
      <div className="gem-room-panel-head">
        <h2 id={id}>
          <Activity size={18} aria-hidden="true" />
          Your numbers
        </h2>
        <Link to="/health-wellness" className="gem-room-add" aria-label="Log an entry or set a target">
          <Plus size={18} aria-hidden="true" />
          Log
        </Link>
      </div>
      <WithLog
        missing={(log) => (
          <>
            <p>
              {log === "unusable"
                ? `Your ${wellnessTable} table doesn't have the columns these numbers need.`
                : "Your wellness log isn't set up yet."}
            </p>
            <Link to="/health-wellness">Open Health and Wellness</Link>
          </>
        )}
      >
        <WellnessNumbers />
      </WithLog>
    </section>
  );
}

function WellnessNumbers() {
  const { day, targets, measures } = useTodayMeasures();
  return <TodayMeasures day={day} targets={targets} measures={measures} />;
}

function useTodayMeasures() {
  const today = useNow().format("YYYY-MM-DD");
  const day = useWellnessDayQuery(today);
  const targets = useWellnessTargetsQuery();
  const measures = day.data && targets.data && todayMeasures(day.data.entries, targets.data.entries, today);
  return { day, targets, measures };
}

function TodayMeasures({ day, targets, measures }: ReturnType<typeof useTodayMeasures>) {
  return (
    <>
      <QueryFeedback query={day.error ? day : targets} />
      {measures?.length === 0 ? <p>Nothing logged today, and no targets yet.</p> : null}
      {measures?.length ? (
        <ul className="gem-health-measures">
          {measures.map((measure) => (
            <Measure key={measure.name} measure={measure} />
          ))}
        </ul>
      ) : null}
      {day.data?.more ? <p role="alert">Only 200 of today&apos;s rows were read, so totals are too low.</p> : null}
    </>
  );
}

const sourceIcons = { measured: Watch, "you-logged": PencilLine, "your-target": Target } as const;
function Source({ source }: { source: WellnessSource }) {
  const Icon = sourceIcons[source];
  return (
    <span className="gem-room-source">
      <Icon size={14} aria-hidden="true" />
      {sourceLabels[source]}
    </span>
  );
}

function WellnessToday() {
  const id = useId();
  const measured = useTodayMeasures();
  const recent = useRecentWellnessQuery();
  const logPath = `/schema/${wellnessTable}`;

  return (
    <div className="gem-room-panel">
      <section aria-labelledby={`${id}-today`}>
        <h2 id={`${id}-today`}>Today</h2>
        <TodayMeasures {...measured} />
      </section>
      <section aria-labelledby={`${id}-recent`}>
        <h3 id={`${id}-recent`}>Latest in the log</h3>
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
  );
}

function WellnessAdd() {
  const id = useId();
  const today = useNow().format("YYYY-MM-DD");
  const targets = useWellnessTargetsQuery();
  const recent = useRecentWellnessQuery();
  const known = [...(recent.data?.entries ?? []), ...(targets.data?.entries ?? [])];

  return (
    <div className="gem-room-panel">
      <section className="gem-question" aria-labelledby={`${id}-add`}>
        <h2 id={`${id}-add`}>Add an entry</h2>
        <WellnessForm kind="entry" today={today} known={known} />
      </section>
      {/* Without the saved targets, a second target today would add a row instead of replacing one. */}
      {targets.data ? (
        <section className="gem-question" aria-labelledby={`${id}-target`}>
          <h2 id={`${id}-target`}>Set a target</h2>
          <p className="gem-question-help">Yours to choose and change. It counts from today.</p>
          <WellnessForm kind="target" today={today} known={known} />
        </section>
      ) : null}
    </div>
  );
}

function Measure({ measure: { name, numbers, target } }: { measure: TodayMeasure }) {
  const otherUnit = target && numbers.length > 0 && !numbers.some(({ unit }) => sameUnit(unit, target.unit));
  return (
    <li>
      <h3>
        <RecordIcon name={name} fallback={Activity} />
        {name}
      </h3>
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
