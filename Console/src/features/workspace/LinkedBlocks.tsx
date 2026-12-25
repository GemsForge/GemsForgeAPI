import { createElement, useState, type FormEvent, type ReactNode } from "react";
import { FileText, NotebookText, Settings2 } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { GemButton, GSelectField } from "@gemsforge/ui-tamagui";
import type { AppBlockChanges, EditorBlock } from "@gemsforge/editor";
import type { WorkspaceViewSummary } from "../../api";
import { useTablesQuery } from "../../data/tableRegistryQueries";
import { useNotebooksQuery, useSpacesQuery, useViewsQuery, useWorkspacePagesQuery } from "../../data/workspaceQueries";
import { formatDay, today } from "../../table-kit";
import { pagePlace } from "./usePageMentions";
import { useViewOptions } from "./useViewOptions";
import { viewLayoutIcon } from "./viewLayoutIcons";
import { useViewRecords, ViewDates, ViewRecords } from "./ViewRecords";
import { WorkspaceDialog } from "./WorkspaceDialog";
import { pagePath, viewPath } from "./workspaceTargets";

interface LinkedBlockProps {
  block: EditorBlock;
  onChange: (changes: AppBlockChanges) => void;
}
interface Target {
  value: string;
  label: string;
}
/** What a list being loaded says about itself. */
interface Loading {
  data?: unknown;
  error: Error | null;
  refetch: () => unknown;
}

const idOf = (value: unknown) => (typeof value === "string" && value ? value : null);
const blockRecords = 25;

/** Chooses what a block shows. */
function TargetDialog({
  noun,
  targets,
  empty,
  value,
  onClose,
  onSave,
}: {
  noun: string;
  targets: readonly Target[];
  /** Said when there is nothing to choose. */
  empty: string;
  value: string | null;
  onClose: () => void;
  onSave: (target: Target) => void;
}) {
  const [chosen, setChosen] = useState(value ?? "");
  const [problem, setProblem] = useState(false);
  const target = targets.find((item) => item.value === chosen);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (target) onSave(target);
    else setProblem(true);
  };
  return (
    <WorkspaceDialog
      title={`Choose a ${noun}`}
      description={`This block shows the ${noun} as it is now. Changing or deleting the block leaves the ${noun} as it is.`}
      onClose={onClose}
      className="view-settings"
    >
      <form className="relation-dialog-step" onSubmit={submit} noValidate>
        {targets.length === 0 ? (
          <p className="relation-dialog-note">{empty}</p>
        ) : (
          <GSelectField
            id="block-target"
            label={noun[0].toUpperCase() + noun.slice(1)}
            value={target?.value ?? ""}
            options={[...targets]}
            onChange={(next) => {
              setProblem(false);
              setChosen(next);
            }}
            wireframe
          />
        )}
        {problem ? (
          <p className="wireframe-value-save-error" role="alert">
            Choose a {noun} first.
          </p>
        ) : null}
        <div className="wireframe-property-details-actions">
          <GemButton type="button" variant="outlined" tone="secondary" onClick={onClose}>
            Cancel
          </GemButton>
          {targets.length > 0 ? <GemButton type="submit">Show this {noun}</GemButton> : null}
        </div>
      </form>
    </WorkspaceDialog>
  );
}

/** A linked block's frame: what it shows, or why it can't and what to do about it. */
function LinkedBlock({
  noun,
  empty,
  targetID,
  targets,
  list,
  onChoose,
  children,
}: {
  noun: string;
  empty: string;
  targetID: string | null;
  targets: readonly Target[];
  list: Loading;
  onChoose: (target: Target) => void;
  /** Draws the target. `settings` is the button that chooses another one. */
  children: (settings: ReactNode) => ReactNode;
}) {
  const [isChoosing, setIsChoosing] = useState(false);
  const choose = () => setIsChoosing(true);
  const target = targets.find((item) => item.value === targetID);
  const settings = (
    <button
      type="button"
      className="linked-block-settings"
      aria-label={`Choose another ${noun}: ${target?.label ?? ""}`}
      title={`Choose another ${noun}`}
      aria-haspopup="dialog"
      onClick={choose}
    >
      <Settings2 size={15} aria-hidden="true" />
    </button>
  );
  const ask = (text: string, action: string, onAction: () => void, role?: "alert") => (
    <div className="linked-block-ask" role={role}>
      <p>{text}</p>
      <button type="button" className="table-kit-more" onClick={onAction}>
        {action}
      </button>
    </div>
  );
  return (
    <div className="linked-block">
      {targetID === null ? (
        ask(`This block has no ${noun} to show yet.`, `Choose a ${noun}`, choose)
      ) : target ? (
        children(settings)
      ) : list.data !== undefined ? (
        ask(`The ${noun} this block showed is gone.`, `Choose another ${noun}`, choose)
      ) : list.error ? (
        ask(`Couldn't load this ${noun}: ${list.error.message}`, "Try again", () => void list.refetch(), "alert")
      ) : (
        <p className="linked-block-note" role="status">
          Loading the {noun}…
        </p>
      )}
      {isChoosing ? (
        <TargetDialog
          noun={noun}
          targets={targets}
          empty={empty}
          value={targetID}
          onClose={() => setIsChoosing(false)}
          onSave={(chosen) => {
            setIsChoosing(false);
            onChoose(chosen);
          }}
        />
      ) : null}
    </div>
  );
}

/** A saved view inside a page: its table, board or other layout, with its records live. */
export function ViewBlock({ block, onChange }: LinkedBlockProps) {
  const viewID = idOf(block.extra?.viewID);
  const views = useViewsQuery();
  const view = views.data?.find((item) => item.viewID === viewID);
  return (
    <LinkedBlock
      noun="view"
      empty="There are no saved views yet. Open a table and save a view first."
      targetID={viewID}
      targets={useViewOptions()}
      list={views}
      onChoose={({ value, label }) =>
        onChange({ extra: { ...block.extra, viewID: value }, props: { ...block.props, name: label } })
      }
    >
      {(settings) => view && <ShownView key={view.viewID} view={view} settings={settings} />}
    </LinkedBlock>
  );
}

function ShownView({ view, settings }: { view: WorkspaceViewSummary; settings: ReactNode }) {
  const navigate = useNavigate();
  const [day, setDay] = useState(today);
  const answer = useViewRecords(view, { day, pageSize: blockRecords });
  const { data } = answer;
  return (
    <>
      <div className="linked-block-head">
        <h2>
          {createElement(viewLayoutIcon(view.viewType), { size: 15, "aria-hidden": true })}
          <Link to={viewPath(view.viewID)}>{view.name || "Untitled view"}</Link>
        </h2>
        <p className="linked-block-note">
          {data
            ? `${data.sources.map((source) => source.title).join(" · ")} · ${data.total.toLocaleString()} ${data.total === 1 ? "record" : "records"}`
            : null}
        </p>
        {settings}
      </div>
      <ViewDates answer={answer} onDay={setDay} />
      <ViewRecords
        answer={answer}
        onOpenSettings={() => void navigate(viewPath(view.viewID))}
        settingsLabel="Open this view"
      />
    </>
  );
}

/** A link to another page, which lists this one under “Linked from”. */
export function PageLinkBlock({ block, onChange }: LinkedBlockProps) {
  const pageID = idOf(block.props.pageId);
  const pages = useWorkspacePagesQuery();
  const lists = { pages: pages.data, spaces: useSpacesQuery().data, tables: useTablesQuery().data };
  const page = pages.data?.find((item) => item.pageID === pageID);
  const place = page && pagePlace(page, lists);
  const targets = (pages.data ?? []).map((item) => {
    const where = pagePlace(item, lists);
    return { value: item.pageID, label: where ? `${item.title} (${where})` : item.title };
  });
  return (
    <LinkedBlock
      noun="page"
      empty="There are no pages yet. Make one from the sidebar first."
      targetID={pageID}
      targets={targets}
      list={pages}
      onChoose={({ value, label }) => onChange({ props: { ...block.props, pageId: value, name: label } })}
    >
      {(settings) =>
        page && (
          <div className="linked-block-head">
            <Link className="linked-block-page" to={pagePath(page.pageID)}>
              <FileText size={15} aria-hidden="true" />
              {page.title}
            </Link>
            {place ? <p className="linked-block-note">{place}</p> : null}
            {settings}
          </div>
        )
      }
    </LinkedBlock>
  );
}

/** A project notebook at a glance: what it is for and where its decisions stand. */
export function NotebookBlock({ block, onChange }: LinkedBlockProps) {
  const notebookID = idOf(block.extra?.notebookID);
  const notebooks = useNotebooksQuery();
  const notebook = notebooks.data?.find((item) => item.notebookID === notebookID);
  return (
    <LinkedBlock
      noun="notebook"
      empty="There are no notebooks yet."
      targetID={notebookID}
      targets={(notebooks.data ?? []).map((item) => ({ value: item.notebookID, label: item.title }))}
      list={notebooks}
      onChoose={({ value, label }) =>
        onChange({ extra: { ...block.extra, notebookID: value }, props: { ...block.props, name: label } })
      }
    >
      {(settings) =>
        notebook && (
          <>
            <div className="linked-block-head">
              <h2>
                <NotebookText size={15} aria-hidden="true" />
                {notebook.title}
              </h2>
              {settings}
            </div>
            {notebook.purpose ? <p>{notebook.purpose}</p> : null}
            <dl className="linked-block-counts">
              {(["decided", "proposed", "open", "blocked"] as const).map((status) => (
                <div key={status}>
                  <dt>{status[0].toUpperCase() + status.slice(1)}</dt>
                  <dd>{notebook.counts[status].toLocaleString()}</dd>
                </div>
              ))}
            </dl>
            {notebook.updatedAt ? (
              <p className="linked-block-note">
                Updated{" "}
                {formatDay(notebook.updatedAt.slice(0, 10), { day: "numeric", month: "short", year: "numeric" })}
              </p>
            ) : null}
          </>
        )
      }
    </LinkedBlock>
  );
}
