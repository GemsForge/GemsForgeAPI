import { useId, useState, type ComponentType, type ReactNode } from "react";
import {
  AlarmClock,
  CalendarClock,
  ChartBar,
  ChartNoAxesGantt,
  Circle,
  CircleCheck,
  CircleHelp,
  Gauge,
  Grid3x3,
  Hand,
  Hash,
  History,
  ListChecks,
  OctagonAlert,
  RefreshCw,
  Route,
  Timer,
  TriangleAlert,
} from "lucide-react";
import { cardDefinition } from "./cardDefinitions";
import { mostUrgentFirst } from "./cardStatus";
import type {
  CardBody,
  CardContent,
  CardItem,
  CardKind,
  CardMeter,
  CardSize,
  CardSource,
  CardStatus,
  Tone,
} from "./cardTypes";
import "./dashboard-cards.css";

type Icon = ComponentType<{ size?: number; "aria-hidden"?: "true"; className?: string }>;

const cardIcons: Record<CardKind, Icon> = {
  NeedsYou: Hand,
  StatusTable: ListChecks,
  TileRow: Hash,
  Meter: Gauge,
  Recap: History,
  Countdown: AlarmClock,
  DayTimeline: CalendarClock,
  Bars: ChartBar,
  StackedBar: ChartNoAxesGantt,
  Matrix: Grid3x3,
  Lanes: Route,
  QandA: CircleHelp,
  Freshness: Timer,
};
const toneIcons: Record<Tone, Icon> = {
  bad: OctagonAlert,
  watch: TriangleAlert,
  neutral: Circle,
  ok: CircleCheck,
};

/** How many records fit. A widget has a fixed height; a page card can be taller. */
const pageLimits: Record<CardSize, number> = { S: 3, M: 5, L: 12 };
const widgetLimits: Record<CardSize, number> = { S: 2, M: 3, L: 7 };
/** Cards whose records take more than a line or two. */
const tallWidgetLimits: Partial<Record<CardKind, Record<CardSize, number>>> = {
  Countdown: { S: 1, M: 2, L: 6 },
  Lanes: { S: 2, M: 2, L: 6 },
  Meter: { S: 1, M: 2, L: 4 },
  QandA: { S: 2, M: 2, L: 6 },
};
const limitOf = (kind: CardKind, size: CardSize, isWidget: boolean) => {
  if (isWidget) return (tallWidgetLimits[kind] ?? widgetLimits)[size];
  return kind === "Meter" && size === "S" ? 1 : pageLimits[size];
};

export type RenderLink = (href: string, children: ReactNode) => ReactNode;
const plainLink: RenderLink = (href, children) => <a href={href}>{children}</a>;

/** A status is always an icon and a word; the colour only repeats them. */
function StatusPill({ status: { word, tone } }: { status: CardStatus }) {
  const ToneIcon = toneIcons[tone];
  return (
    <span className="dash-status" data-tone={tone}>
      <ToneIcon size={13} aria-hidden="true" />
      {word}
    </span>
  );
}

interface Shown {
  size: CardSize;
  limit: number;
  isWidget: boolean;
  link: RenderLink;
}

const Title = ({ item, link }: { item: CardItem; link: RenderLink }) => (
  <span className="dash-title">{item.href ? link(item.href, item.title) : item.title}</span>
);
const More = ({ count }: { count: number }) => (count > 0 ? <p className="dash-more">And {count} more</p> : null);

function NeedsYou({ body, limit, link }: Shown & { body: Extract<CardBody, { kind: "NeedsYou" }> }) {
  return (
    <>
      <ol className="dash-needs">
        {body.items.slice(0, limit).map((item) => (
          <li key={item.id}>
            <Title item={item} link={link} />
            {item.status ? <StatusPill status={item.status} /> : null}
            {item.why ? <span className="dash-note">{item.why}</span> : null}
          </li>
        ))}
      </ol>
      <More count={body.items.length - limit} />
    </>
  );
}

function Recap({ body, limit, link, isWidget }: Shown & { body: Extract<CardBody, { kind: "Recap" }> }) {
  const each = isWidget ? Math.max(0, limit - 3) : limit;
  return (
    <div className="dash-recap">
      {body.columns.map(({ status, items }) => (
        <div key={status.word}>
          <h3>
            <StatusPill status={status} /> <span className="dash-count">{items.length}</span>
          </h3>
          {each === 0 ? null : items.length === 0 ? (
            <p className="dash-note">None.</p>
          ) : (
            <ul>
              {items.slice(0, each).map((item) => (
                <li key={item.id}>
                  <Title item={item} link={link} />
                </li>
              ))}
            </ul>
          )}
          {each === 0 ? null : <More count={items.length - each} />}
        </div>
      ))}
    </div>
  );
}

function TileRow({ body, size, isWidget }: Shown & { body: Extract<CardBody, { kind: "TileRow" }> }) {
  const tiles = isWidget ? body.tiles.slice(0, { S: 1, M: 3, L: 6 }[size]) : body.tiles;
  return (
    <dl className="dash-tiles">
      {tiles.map((tile) => (
        <div key={tile.id}>
          <dt>{tile.label}</dt>
          <dd>
            {tile.value ?? (
              <>
                <span aria-hidden="true">—</span>
                <span className="sr-only">No number yet</span>
              </>
            )}
            {tile.note ? <span className="dash-note">{tile.note}</span> : null}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function MeterBar({ meter }: { meter: CardMeter }) {
  if (meter.percent === null) return null;
  return (
    <span
      className="dash-meter-track"
      role="meter"
      aria-label={meter.title}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.min(100, meter.percent)}
      aria-valuetext={`${meter.percent}%, ${meter.used} of ${meter.total}`}
    >
      <span data-tone={meter.status.tone} style={{ inlineSize: `${Math.min(100, meter.percent)}%` }} />
    </span>
  );
}

function Meters({ body, limit, link }: Shown & { body: Extract<CardBody, { kind: "Meter" }> }) {
  return (
    <>
      <ul className="dash-meters">
        {body.meters.slice(0, limit).map((meter) => (
          <li key={meter.id}>
            <span className="dash-meter-head">
              <Title item={meter} link={link} />
              <strong>{meter.percent === null ? "—" : `${meter.percent}%`}</strong>
            </span>
            <MeterBar meter={meter} />
            <span className="dash-meter-foot">
              <StatusPill status={meter.status} />
              <span className="dash-note">
                {meter.used} of {meter.total}
                {meter.left ? `, ${meter.left}` : ""}
              </span>
            </span>
          </li>
        ))}
      </ul>
      <More count={body.meters.length - limit} />
    </>
  );
}

function StatusTable({
  body,
  size,
  limit,
  link,
  isWidget,
}: Shown & { body: Extract<CardBody, { kind: "StatusTable" }> }) {
  const cells = isWidget || size === "S" ? 0 : size === "M" ? 2 : 3;
  return (
    <>
      <table className="dash-table">
        <thead>
          <tr>
            <th scope="col">Name</th>
            <th scope="col">Status</th>
            {body.columns.slice(0, cells).map((column) => (
              <th key={column} scope="col">
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {body.rows.slice(0, limit).map((row) => (
            <tr key={row.id}>
              <th scope="row">
                <Title item={row} link={link} />
              </th>
              <td>
                <StatusPill status={row.status} />
              </td>
              {row.cells.slice(0, cells).map((cell, index) => (
                <td key={body.columns[index]}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <More count={body.rows.length - limit} />
    </>
  );
}

function Matrix({ body, size, limit, link, isWidget }: Shown & { body: Extract<CardBody, { kind: "Matrix" }> }) {
  const [place, setPlace] = useState("");
  const isNarrow = size === "S";
  // A place that is gone from the records falls back to what the card shows first.
  const picked = body.places.includes(place) ? place : isNarrow ? body.places[0] : "";
  const places = picked ? [picked] : isWidget ? body.places.slice(0, 3) : body.places;
  return (
    <>
      {!isWidget && body.places.length > 1 ? (
        <label className="dash-picker">
          Place
          <select value={picked} onChange={(event) => setPlace(event.currentTarget.value)}>
            {isNarrow ? null : <option value="">All places</option>}
            {body.places.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {/* Many places scroll sideways inside the card, so the keyboard needs a way in. */}
      <div className="dash-scroll" role="region" aria-label="Items by place" tabIndex={isWidget ? undefined : 0}>
        <table className="dash-table">
          <thead>
            <tr>
              <th scope="col">Item</th>
              {places.map((name) => (
                <th key={name} scope="col">
                  {name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {body.rows.slice(0, limit).map((row) => (
              <tr key={row.id}>
                <th scope="row">
                  <Title item={row} link={link} />
                </th>
                {places.map((name) => {
                  const status = row.cells[body.places.indexOf(name)];
                  return (
                    <td key={name}>
                      {status ? (
                        <StatusPill status={status} />
                      ) : (
                        <span className="dash-note">
                          <span aria-hidden="true">—</span>
                          <span className="sr-only">Not here</span>
                        </span>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <More count={body.rows.length - limit} />
    </>
  );
}

function Bars({ body, limit, link }: Shown & { body: Extract<CardBody, { kind: "Bars" }> }) {
  const most = Math.max(...body.bars.map((bar) => bar.value), 0);
  return (
    <>
      <ul className="dash-bars">
        {body.bars.slice(0, limit).map((bar) => (
          <li key={bar.id}>
            <Title item={bar} link={link} />
            <span className="dash-bar" aria-hidden="true">
              <span style={{ inlineSize: `${most > 0 ? Math.max(0, (bar.value / most) * 100) : 0}%` }} />
            </span>
            <strong>{bar.text}</strong>
          </li>
        ))}
      </ul>
      <More count={body.bars.length - limit} />
    </>
  );
}

function StackedBar({ body, size, isWidget }: Shown & { body: Extract<CardBody, { kind: "StackedBar" }> }) {
  const total = body.segments.reduce((sum, segment) => sum + segment.count, 0);
  // Where only some of the key fits, what went wrong is what stays.
  const kept = isWidget ? mostUrgentFirst(body.segments).slice(0, { S: 3, M: 4, L: 6 }[size]) : body.segments;
  const keys = body.segments.filter((segment) => kept.includes(segment));
  return (
    <>
      <div className="dash-stack" aria-hidden="true">
        {body.segments.map(({ status, count }) => (
          <span key={status.word} data-tone={status.tone} style={{ flexGrow: count }} />
        ))}
      </div>
      <ul className="dash-key">
        {keys.map(({ status, count }) => (
          <li key={status.word}>
            <StatusPill status={status} /> <strong>{count}</strong>{" "}
            <span className="dash-note">{Math.round((count / total) * 100)}%</span>
          </li>
        ))}
      </ul>
      {body.reasons.length > 0 && size !== "S" && !(isWidget && size === "M") ? (
        <div className="dash-reasons">
          <h3>Top reasons</h3>
          <ul className="dash-bars">
            {body.reasons.map(({ label, count }) => (
              <li key={label}>
                <span className="dash-title">{label}</span>
                <span className="dash-bar" aria-hidden="true">
                  <span style={{ inlineSize: `${(count / body.reasons[0].count) * 100}%` }} />
                </span>
                <strong>{count}</strong>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </>
  );
}

function Lanes({ body, limit, link }: Shown & { body: Extract<CardBody, { kind: "Lanes" }> }) {
  return (
    <>
      <ul className="dash-lanes">
        {body.rows.slice(0, limit).map((row) => (
          <li key={row.id}>
            <Title item={row} link={link} />
            {row.at < 0 ? (
              <span className="dash-note">Not on a step yet</span>
            ) : (
              <ol>
                {body.steps.map((step, index) => {
                  const state = index < row.at ? "done" : index === row.at ? "now" : "later";
                  const StepIcon = state === "later" ? Circle : CircleCheck;
                  return (
                    <li key={step} data-state={state} aria-current={state === "now" ? "step" : undefined}>
                      <StepIcon size={13} aria-hidden="true" />
                      <span className="dash-step">{step}</span>
                      <span className="sr-only">
                        {state === "done" ? " (passed)" : state === "now" ? " (here now)" : " (to come)"}
                      </span>
                    </li>
                  );
                })}
              </ol>
            )}
          </li>
        ))}
      </ul>
      <More count={body.rows.length - limit} />
    </>
  );
}

function QandA({ body, limit, link }: Shown & { body: Extract<CardBody, { kind: "QandA" }> }) {
  return (
    <>
      <dl className="dash-answers">
        {body.items.slice(0, limit).map((item) => (
          <div key={item.id}>
            <dt>
              <Title item={item} link={link} />
            </dt>
            <dd>
              {item.answer ?? <span className="dash-note">Not known yet</span>}
              {item.link ? (
                <a className="dash-answer-link" href={item.link} target="_blank" rel="noreferrer">
                  Source<span className="sr-only"> for {item.title} (opens a new tab)</span>
                </a>
              ) : null}
            </dd>
          </div>
        ))}
      </dl>
      <More count={body.items.length - limit} />
    </>
  );
}

function DayTimeline({ body, limit, link }: Shown & { body: Extract<CardBody, { kind: "DayTimeline" }> }) {
  const { now, nowText, allDay, events } = body;
  const passed = events.filter((event) => event.minutes < now);
  const left = events.filter((event) => event.minutes >= now);
  // What is still to come matters most, so earlier events are the first to go when space runs out.
  const room = Math.max(0, limit - Math.min(allDay.length, limit));
  const kept = Math.min(left.length, room);
  const shownPassed = room > kept ? passed.slice(kept - room) : [];
  const shownLeft = left.slice(0, kept);
  const hidden = allDay.length + events.length - Math.min(allDay.length, limit) - shownPassed.length - kept;
  // The strip runs over the whole hours around the day's events and the time now.
  const times = [now, ...events.map((event) => event.minutes)];
  const start = Math.floor(Math.min(...times) / 60);
  const end = Math.max(start + 1, Math.ceil((Math.max(...times) + 1) / 60));
  const place = (minutes: number) => `${((minutes - start * 60) / ((end - start) * 60)) * 100}%`;
  const every = Math.ceil((end - start) / 6);
  const row = (event: (typeof events)[number], isPassed: boolean) => (
    <li key={event.id} data-passed={isPassed}>
      <time>{event.time}</time>
      <Title item={event} link={link} />
      {isPassed ? <span className="sr-only"> (passed)</span> : null}
    </li>
  );
  return (
    <>
      {events.length > 0 ? (
        <div className="dash-strip" aria-hidden="true">
          {Array.from({ length: Math.floor((end - start) / every) + 1 }, (_, index) => start + index * every).map(
            (hour) => (
              <span key={hour} className="dash-strip-hour" style={{ insetInlineStart: place(hour * 60) }}>
                {`${hour % 12 || 12} ${hour % 24 < 12 ? "AM" : "PM"}`}
              </span>
            ),
          )}
          {events.map((event) => (
            <span
              key={event.id}
              className="dash-strip-dot"
              data-passed={event.minutes < now}
              style={{ insetInlineStart: place(event.minutes) }}
            />
          ))}
          <span className="dash-strip-now" style={{ insetInlineStart: place(now) }} />
        </div>
      ) : null}
      <ol className="dash-day">
        {allDay.slice(0, limit).map((item) => (
          <li key={item.id}>
            <span className="dash-all-day">All day</span>
            <Title item={item} link={link} />
          </li>
        ))}
        {shownPassed.map((event) => row(event, true))}
        <li className="dash-now">
          <time>{nowText}</time> Now
        </li>
        {shownLeft.map((event) => row(event, false))}
      </ol>
      <More count={hidden} />
    </>
  );
}

function Countdown({ body, limit, link }: Shown & { body: Extract<CardBody, { kind: "Countdown" }> }) {
  return (
    <>
      <ul className="dash-countdown">
        {body.items.slice(0, limit).map((item) => (
          <li key={item.id}>
            <strong>{item.count}</strong>
            <Title item={item} link={link} />
            <span className="dash-countdown-foot">
              <StatusPill status={item.status} />
              <span className="dash-note">{item.when}</span>
            </span>
          </li>
        ))}
      </ul>
      <More count={body.items.length - limit} />
    </>
  );
}

function Freshness({ body }: { body: Extract<CardBody, { kind: "Freshness" }> }) {
  return (
    <div className="dash-fresh">
      <strong>{body.stamp ?? "—"}</strong>
      {body.status ? <StatusPill status={body.status} /> : null}
    </div>
  );
}

function Body({ body, ...shown }: Shown & { body: CardBody }) {
  switch (body.kind) {
    case "NeedsYou":
      return <NeedsYou body={body} {...shown} />;
    case "Recap":
      return <Recap body={body} {...shown} />;
    case "TileRow":
      return <TileRow body={body} {...shown} />;
    case "Meter":
      return <Meters body={body} {...shown} />;
    case "StatusTable":
      return <StatusTable body={body} {...shown} />;
    case "Matrix":
      return <Matrix body={body} {...shown} />;
    case "Bars":
      return <Bars body={body} {...shown} />;
    case "StackedBar":
      return <StackedBar body={body} {...shown} />;
    case "Lanes":
      return <Lanes body={body} {...shown} />;
    case "QandA":
      return <QandA body={body} {...shown} />;
    case "DayTimeline":
      return <DayTimeline body={body} {...shown} />;
    case "Countdown":
      return <Countdown body={body} {...shown} />;
    case "Freshness":
      return <Freshness body={body} />;
  }
}

export interface DashboardCardProps {
  kind: CardKind;
  question: string;
  size: CardSize;
  /** Null shows the card's own empty state. */
  content: CardContent | null;
  sources?: readonly CardSource[];
  /** Anything the reader must know about the numbers, such as records left out. */
  notes?: readonly string[];
  /** Takes the place of the card's contents while they load, or when they can't. */
  message?: ReactNode;
  /** Buttons beside the question. */
  actions?: ReactNode;
  onRefresh?: () => void;
  isRefreshing?: boolean;
  /** Draws a link inside the app. Left out, links are plain ones. */
  link?: RenderLink;
  /** A fixed 170 × 170, 364 × 170 or 364 × 380 box: only the question and the card, with nothing to press but links. */
  isWidget?: boolean;
}

/**
 * One section of a dashboard: the question, a one-line finding, the card and its source. It draws plain
 * data and asks for none, so the Console, a widget and the avatar app can share it.
 */
export function DashboardCard({
  kind,
  question,
  size,
  content,
  sources = [],
  notes = [],
  message,
  actions,
  onRefresh,
  isRefreshing = false,
  link = plainLink,
  isWidget = false,
}: DashboardCardProps) {
  const id = useId();
  const CardIcon = cardIcons[kind];
  const { empty } = cardDefinition(kind);
  const limit = limitOf(kind, size, isWidget);
  return (
    <section
      className={`dash-card${isWidget ? " is-widget" : ""}`}
      data-card={kind}
      data-size={size}
      aria-labelledby={`${id}-question`}
    >
      <div className="dash-head">
        <h2 id={`${id}-question`}>
          <CardIcon size={16} aria-hidden="true" />
          {question}
        </h2>
        {actions}
      </div>
      {message ?? (
        <>
          {content ? <p className={isWidget ? "sr-only" : "dash-finding"}>{content.finding}</p> : null}
          <div className="dash-body">
            {content ? (
              <Body body={content.body} size={size} limit={limit} isWidget={isWidget} link={link} />
            ) : (
              <p className="dash-empty">{empty}</p>
            )}
          </div>
        </>
      )}
      {kind === "Freshness" && onRefresh && !message && !isWidget ? (
        <button type="button" className="dash-button" disabled={isRefreshing} onClick={onRefresh}>
          <RefreshCw size={14} aria-hidden="true" />
          {isRefreshing ? "Refreshing…" : "Refresh now"}
        </button>
      ) : null}
      {notes.map((note) => (
        <p key={note} className="dash-warning">
          <TriangleAlert size={13} aria-hidden="true" />
          {note}
        </p>
      ))}
      {sources.length > 0 && !isWidget ? (
        <p className="dash-source">
          Source:{" "}
          {sources.map((source, index) => (
            <span key={source.name}>
              {index > 0 ? "; " : ""}
              {source.href ? link(source.href, source.name) : source.name}
              {source.detail ? `, ${source.detail}` : ""}
            </span>
          ))}
        </p>
      ) : null}
    </section>
  );
}
