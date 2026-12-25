import { useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Settings2 } from "lucide-react";
import type { AppBlockChanges, EditorBlock } from "@gemsforge/editor";
import type { WorkspaceViewSummary } from "../../api";
import { CARD_ROWS_LIMIT, useCardRowsQuery, useViewSummaries } from "../../data/viewQueries";
import { useViewsQuery } from "../../data/workspaceQueries";
import { useNow } from "../../hooks/useNow";
import { viewPath } from "../workspace/workspaceTargets";
import { recordsAnswer, tileQuestions, tilesAnswer, togetherQuestion } from "./cardAnswer";
import { cardDefinition } from "./cardDefinitions";
import { CardSettingsDialog } from "./CardSettingsDialog";
import {
  chooseFields,
  readCardSettings,
  writeCardSettings,
  type CardSettings,
  type TileSettings,
} from "./cardSettings";
import type { CardKind } from "./cardTypes";
import { DashboardCard, type DashboardCardProps, type RenderLink } from "./DashboardCard";

const appLink: RenderLink = (href, children) => <Link to={href}>{children}</Link>;
const recordCount = (count: number) => `${count.toLocaleString("en-GB")} ${count === 1 ? "record" : "records"}`;

/** A dashboard card on a page: it reads its saved views, and its settings open from the corner. */
export function CardBlock({ block, onChange }: { block: EditorBlock; onChange: (changes: AppBlockChanges) => void }) {
  const settings = useMemo(() => readCardSettings(block), [block]);
  const [isEditing, setIsEditing] = useState(false);
  const frame: Frame = {
    settings,
    openSettings: () => setIsEditing(true),
    common: {
      kind: settings.kind,
      question: settings.question,
      size: settings.size,
      link: appLink,
      actions: (
        <button
          type="button"
          className="dash-settings"
          aria-label={`Card settings: ${settings.question}`}
          title="Card settings"
          onClick={() => setIsEditing(true)}
        >
          <Settings2 size={15} aria-hidden="true" />
        </button>
      ),
    },
  };
  return (
    <>
      {settings.kind === "TileRow" ? <TileRowCard {...frame} /> : <RecordsCard {...frame} kind={settings.kind} />}
      {isEditing ? (
        <CardSettingsDialog
          settings={settings}
          onClose={() => setIsEditing(false)}
          onSave={(next) => {
            onChange(writeCardSettings(next, block));
            setIsEditing(false);
          }}
        />
      ) : null}
    </>
  );
}

interface Frame {
  settings: CardSettings;
  openSettings: () => void;
  common: Pick<DashboardCardProps, "kind" | "question" | "size" | "link" | "actions">;
}

function Ask({ children, action, onAction }: { children: ReactNode; action: string; onAction: () => void }) {
  return (
    <div className="dash-ask">
      <p>{children}</p>
      <button type="button" className="dash-button" onClick={onAction}>
        {action}
      </button>
    </div>
  );
}

const Failed = ({ reason, onRetry }: { reason: string; onRetry: () => void }) => (
  <div role="alert">
    <Ask action="Try again" onAction={onRetry}>
      Couldn't load this card: {reason}
    </Ask>
  </div>
);

const Loading = () => (
  <p className="dash-empty" role="status">
    Loading…
  </p>
);

const viewSource = (view: WorkspaceViewSummary | undefined, detail?: string) => ({
  name: view?.name || "Untitled view",
  href: view && viewPath(view.viewID),
  detail,
});

/** Every card but the Tile row: one view, read record by record. */
function RecordsCard({ settings, openSettings, common, kind }: Frame & { kind: Exclude<CardKind, "TileRow"> }) {
  const { viewID } = settings;
  const views = useViewsQuery();
  const view = views.data?.find((item) => item.viewID === viewID);
  const isGone = views.data !== undefined && viewID !== null && !view;
  const records = useCardRowsQuery(isGone ? null : viewID);
  const now = useNow();
  const { data } = records;
  const { fields, problem } = useMemo(
    () => chooseFields(cardDefinition(kind).roles, settings.fields, data?.fields ?? []),
    [data, kind, settings.fields],
  );
  const [together] = useViewSummaries([isGone || problem ? null : togetherQuestion(settings, fields)]);
  const content = useMemo(
    () => (data && !problem ? recordsAnswer(settings, data, fields, together.data, view?.name, now.toDate()) : null),
    [data, fields, now, problem, settings, together.data, view?.name],
  );

  if (viewID === null || isGone)
    return (
      <DashboardCard
        {...common}
        content={null}
        message={
          <Ask action="Choose a view" onAction={openSettings}>
            {isGone ? "The view this card read is gone." : "This card has no view to read yet."}
          </Ask>
        }
      />
    );
  const failed = [records, together].find((query) => query.isError && !query.data);
  const message = failed ? (
    <Failed reason={failed.error?.message ?? "no answer."} onRetry={() => void failed.refetch()} />
  ) : !data || (together.isLoading && !together.data) ? (
    <Loading />
  ) : problem ? (
    <Ask action="Card settings" onAction={openSettings}>
      {problem}
    </Ask>
  ) : undefined;
  const isCut = data !== undefined && data.rows.length < data.total && !settings.together;
  return (
    <DashboardCard
      {...common}
      content={content}
      message={message}
      sources={[viewSource(view, data && recordCount(data.total))]}
      notes={[
        ...(isCut
          ? [
              `Counts the first ${data.rows.length.toLocaleString("en-GB")} of ${recordCount(data.total)}. Filter the view to read fewer than ${CARD_ROWS_LIMIT.toLocaleString("en-GB")}.`,
            ]
          : []),
        ...(records.isError && data ? ["Couldn't refresh, so these numbers may be old."] : []),
        ...(data?.notices ?? []),
      ]}
      onRefresh={() => void records.refetch()}
      isRefreshing={records.isFetching}
    />
  );
}

/** Several numbers, each worked out by the API over every record of its own view. */
function TileRowCard({ settings, openSettings, common }: Frame) {
  const views = useViewsQuery();
  const { tiles } = settings;
  const viewOf = (tile: TileSettings) => views.data?.find((item) => item.viewID === tile.viewID);
  const answers = useViewSummaries(tileQuestions(tiles, views.data));
  if (tiles.length === 0)
    return (
      <DashboardCard
        {...common}
        content={null}
        message={
          <Ask action="Choose the numbers" onAction={openSettings}>
            This card has no numbers yet.
          </Ask>
        }
      />
    );
  const isLoading = answers.some((answer) => answer.isLoading);
  const content = tilesAnswer(
    tiles,
    views.data,
    answers.map(({ data, error }) => ({ data, error })),
  );
  const used = [...new Set(tiles.map(viewOf))].filter((view) => view !== undefined);
  return (
    <DashboardCard
      {...common}
      content={content}
      message={isLoading ? <Loading /> : undefined}
      sources={used.map((view) => viewSource(view))}
    />
  );
}
