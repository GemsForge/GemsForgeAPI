import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { GemButton, GemTextField, GSelectField } from "@gemsforge/ui-tamagui";
import type { TamaguiElement } from "tamagui";
import { APIError } from "@gemsforge/engine/api";
import { QueryFeedback } from "@gemsforge/engine/components/QueryFeedback";
import { presentError } from "@gemsforge/engine/components/errorPresentation";
import { useDomainsQuery } from "@gemsforge/engine/data/domainQueries";
import { useExpenseCategoriesQuery } from "@gemsforge/engine/data/lifeQueries";
import {
  useArchiveLifeAreaMutation,
  useCreateLifeAreaMutation,
  useLifeAreasQuery,
  useOrderLifeAreasMutation,
  usePatchLifeAreaMutation,
  useSetCategoryAreaMutation,
  useSetTableAreaMutation,
} from "@gemsforge/engine/data/lifeAreaQueries";
import { useTablesQuery } from "@gemsforge/engine/data/tableRegistryQueries";
import type { Domain, LifeArea } from "@gemsforge/engine/types";
import { WireframeSystemPage } from "../workspace/WireframeSystemPages";
import { lifeAreaHue, lifeAreaHues } from "@gemsforge/engine/features/workspace/lifeAreaGroups";

/** GSelectField can't hold an empty value, so "no area" and "no hue" use this. */
const none = "none";

function messageFor(error: unknown) {
  // The API's own reason says what to fix (a duplicate name, an archived area).
  return error instanceof APIError && error.status >= 400 && error.status < 500 && error.status !== 404
    ? error.message
    : presentError(error).message;
}

/** Active areas in display order: by Domain, then by the saved order. */
export function orderedAreas(areas: readonly LifeArea[], domains: readonly Domain[]) {
  const domainOrder = new Map(domains.map((domain, index) => [domain.id, index]));
  return [...areas].sort(
    (left, right) =>
      (domainOrder.get(left.domainID) ?? Number.MAX_SAFE_INTEGER) -
        (domainOrder.get(right.domainID) ?? Number.MAX_SAFE_INTEGER) || left.sortOrder - right.sortOrder,
  );
}

/** The whole active order after moving one area up or down among the areas of its Domain. */
export function moveArea(ordered: readonly LifeArea[], areaID: string, direction: -1 | 1): string[] | null {
  const index = ordered.findIndex((area) => area.areaID === areaID);
  if (index < 0) return null;
  const target = index + direction;
  if (target < 0 || target >= ordered.length || ordered[target].domainID !== ordered[index].domainID) return null;
  const ids = ordered.map((area) => area.areaID);
  [ids[index], ids[target]] = [ids[target], ids[index]];
  return ids;
}

/**
 * Life areas (#699): add, rename, reorder, archive and restore the parts of your life inside each
 * Domain, and choose the area of each table and budget category.
 */
export function LifeAreasView() {
  const domains = useDomainsQuery();
  const areas = useLifeAreasQuery(true);
  const tables = useTablesQuery();
  const categories = useExpenseCategoriesQuery(true);
  const create = useCreateLifeAreaMutation();
  const patch = usePatchLifeAreaMutation();
  const order = useOrderLifeAreasMutation();
  const archive = useArchiveLifeAreaMutation();
  const setTableArea = useSetTableAreaMutation();
  const setCategoryArea = useSetCategoryAreaMutation();
  const [status, setStatus] = useState<{ message: string; error?: boolean } | null>(null);
  // Archive and Restore move a row to another list, which drops keyboard focus: this names the
  // button that should take it once the list has caught up.
  const [focusLabel, setFocusLabel] = useState<string | null>(null);
  useEffect(() => {
    if (!focusLabel) return;
    const target = document.querySelector<HTMLElement>(`[aria-label="${CSS.escape(focusLabel)}"]`);
    if (!target) return;
    target.focus();
    setFocusLabel(null);
  }, [focusLabel, areas.data]);

  const domainList = domains.data ?? [];
  const allAreas = areas.data ?? [];
  const active = orderedAreas(
    allAreas.filter((area) => !area.archivedAt),
    domainList,
  );
  const archived = allAreas.filter((area) => area.archivedAt);
  const areaName = (areaID: string | null | undefined) => allAreas.find((area) => area.areaID === areaID)?.name;
  const areaOptions = (currentID: string | null | undefined) => [
    { value: none, label: "No area" },
    ...active.map((area) => ({
      value: area.areaID,
      label: area.name,
      group: domainList.find((domain) => domain.id === area.domainID)?.title,
    })),
    // A link to an archived area stays until it's changed.
    ...archived
      .filter((area) => area.areaID === currentID)
      .map((area) => ({ value: area.areaID, label: `${area.name} (archived)` })),
  ];

  const run = async (success: string, action: () => Promise<unknown>) => {
    try {
      await action();
      setStatus({ message: success });
      return true;
    } catch (error) {
      setStatus({ message: messageFor(error), error: true });
      return false;
    }
  };

  return (
    <WireframeSystemPage
      title="Life areas"
      description="Group your tables by the parts of your life. Each area belongs to one domain."
      count={active.length}
      countLabel={{ singular: "area", plural: "areas" }}
    >
      {/* Both regions stay in the page so screen readers announce each change. */}
      <p className="life-areas-status" role="status">
        {status && !status.error ? status.message : ""}
      </p>
      <p className="life-areas-status is-error" role="alert">
        {status?.error ? status.message : ""}
      </p>
      <QueryFeedback query={domains} />
      <QueryFeedback query={areas} />
      {domains.data && domainList.length === 0 ? (
        <section className="wireframe-empty-state">
          <strong>No domains in this hub yet</strong>
          <p>
            Every area belongs to a domain. Add a domain on the Domains page, or assign your existing domains to this
            hub, then come back to add areas.
          </p>
        </section>
      ) : null}

      {domainList.length > 0 ? (
        <AddAreaForm
          domains={domainList}
          pending={create.isPending}
          onAdd={(payload) => run(`Added ${payload.name}.`, () => create.mutateAsync(payload))}
        />
      ) : null}

      {areas.data && domainList.length > 0 ? (
        active.length === 0 ? (
          <section className="wireframe-empty-state">
            <strong>No areas yet</strong>
            <p>Add your first area above. Until then, every table shows under &ldquo;No area yet&rdquo;.</p>
          </section>
        ) : (
          domainList
            .filter((domain) => active.some((area) => area.domainID === domain.id))
            .map((domain) => (
              <section className="life-areas-domain" key={domain.id} aria-labelledby={`life-areas-domain-${domain.id}`}>
                <h2 id={`life-areas-domain-${domain.id}`} className="life-areas-heading">
                  {domain.title}
                </h2>
                <ol className="life-areas-list">
                  {active
                    .filter((area) => area.domainID === domain.id)
                    .map((area) => (
                      <AreaRow
                        key={area.areaID}
                        area={area}
                        canMoveUp={moveArea(active, area.areaID, -1) !== null}
                        canMoveDown={moveArea(active, area.areaID, 1) !== null}
                        onMove={(direction) => {
                          const ids = moveArea(active, area.areaID, direction);
                          if (ids)
                            void run(`Moved ${area.name} ${direction < 0 ? "up" : "down"}.`, () =>
                              order.mutateAsync(ids),
                            );
                        }}
                        onRename={(name) =>
                          run(`Renamed to ${name}.`, () => patch.mutateAsync({ areaID: area.areaID, patch: { name } }))
                        }
                        onHue={(hueToken) =>
                          void run(`Changed the hue of ${area.name}.`, () =>
                            patch.mutateAsync({ areaID: area.areaID, patch: { hueToken } }),
                          )
                        }
                        onArchive={() =>
                          void run(`Archived ${area.name}. Its tables and categories keep their link.`, () =>
                            archive.mutateAsync({ areaID: area.areaID, archived: true }),
                          ).then((done) => done && setFocusLabel(`Restore ${area.name}`))
                        }
                      />
                    ))}
                </ol>
              </section>
            ))
        )
      ) : null}

      {archived.length > 0 ? (
        <section className="life-areas-domain" aria-labelledby="life-areas-archived">
          <h2 id="life-areas-archived" className="life-areas-heading">
            Archived
          </h2>
          <ul className="life-areas-list">
            {archived.map((area) => (
              <li className="life-areas-row" key={area.areaID}>
                <span className="life-areas-name">{area.name}</span>
                <GemButton
                  variant="quiet"
                  tone="secondary"
                  onClick={() =>
                    void run(`Restored ${area.name}.`, () =>
                      archive.mutateAsync({ areaID: area.areaID, archived: false }),
                    ).then((done) => done && setFocusLabel(`Archive ${area.name}`))
                  }
                  aria-label={`Restore ${area.name}`}
                >
                  Restore
                </GemButton>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="life-areas-domain" aria-labelledby="life-areas-tables">
        <h2 id="life-areas-tables" className="life-areas-heading">
          Tables
        </h2>
        <p className="life-areas-hint">A table&rsquo;s records belong to its area.</p>
        <QueryFeedback query={tables} />
        <ul className="life-areas-list">
          {(tables.data ?? []).map((table) => (
            <li className="life-areas-row" key={table.tableID}>
              <span className="life-areas-name">{table.title}</span>
              <GSelectField
                wireframe
                width="medium"
                showLabel={false}
                label={`Area for ${table.title}`}
                value={table.areaID ?? none}
                options={areaOptions(table.areaID)}
                onChange={(value) =>
                  void run(
                    value === none ? `${table.title} has no area now.` : `${table.title} is in ${areaName(value)}.`,
                    () => setTableArea.mutateAsync({ tableID: table.tableID, areaID: value === none ? "" : value }),
                  )
                }
              />
            </li>
          ))}
        </ul>
      </section>

      <section className="life-areas-domain" aria-labelledby="life-areas-categories">
        <h2 id="life-areas-categories" className="life-areas-heading">
          Budget categories
        </h2>
        <p className="life-areas-hint">
          Spending counts toward its category&rsquo;s area, or else the Transactions table&rsquo;s area.
        </p>
        <QueryFeedback query={categories} />
        {categories.data && categories.data.length === 0 ? (
          <p className="life-areas-hint">No budget categories yet.</p>
        ) : null}
        <ul className="life-areas-list">
          {(categories.data ?? []).map((category) => (
            <li className="life-areas-row" key={category.id}>
              <span className="life-areas-name">{category.name}</span>
              <GSelectField
                wireframe
                width="medium"
                showLabel={false}
                label={`Area for ${category.name}`}
                value={category.areaID ?? none}
                options={areaOptions(category.areaID)}
                onChange={(value) =>
                  void run(
                    value === none ? `${category.name} has no area now.` : `${category.name} is in ${areaName(value)}.`,
                    () =>
                      setCategoryArea.mutateAsync({
                        id: category.id,
                        name: category.name,
                        areaID: value === none ? "" : value,
                      }),
                  )
                }
              />
            </li>
          ))}
        </ul>
      </section>
    </WireframeSystemPage>
  );
}

function AddAreaForm({
  domains,
  pending,
  onAdd,
}: {
  domains: readonly Domain[];
  pending: boolean;
  onAdd: (payload: { domainID: string; name: string; hueToken?: string }) => Promise<boolean>;
}) {
  const [name, setName] = useState("");
  const [domainID, setDomainID] = useState(domains[0]?.id ?? "");
  const [hue, setHue] = useState<string>(none);
  const [error, setError] = useState<string | undefined>();

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) {
      setError("Enter a name.");
      return;
    }
    setError(undefined);
    const added = await onAdd({ domainID, name: name.trim(), ...(hue === none ? {} : { hueToken: hue }) });
    if (added) setName("");
  };

  return (
    <form className="life-areas-add" noValidate onSubmit={(event) => void submit(event)} aria-label="Add an area">
      <GemTextField
        label="Area name"
        value={name}
        width="medium"
        required
        error={error}
        onChange={(event: ChangeEvent<HTMLInputElement>) => setName(event.target.value)}
      />
      <GSelectField
        wireframe
        width="medium"
        label="Domain"
        required
        value={domainID}
        options={domains.map((domain) => ({ value: domain.id, label: domain.title }))}
        onChange={setDomainID}
      />
      <GSelectField
        wireframe
        width="short"
        label="Hue"
        value={hue}
        options={[
          { value: none, label: "No hue" },
          ...lifeAreaHues.map((option) => ({ value: option.token, label: option.label })),
        ]}
        onChange={setHue}
      />
      <GemButton type="submit" disabled={pending} className="life-areas-add-button">
        {pending ? "Adding…" : "Add area"}
      </GemButton>
    </form>
  );
}

function AreaRow({
  area,
  canMoveUp,
  canMoveDown,
  onMove,
  onRename,
  onHue,
  onArchive,
}: {
  area: LifeArea;
  canMoveUp: boolean;
  canMoveDown: boolean;
  onMove: (direction: -1 | 1) => void;
  onRename: (name: string) => Promise<boolean>;
  onHue: (hueToken: string) => void;
  onArchive: () => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const renameField = useRef<HTMLInputElement | HTMLTextAreaElement>(null);
  const renameButton = useRef<TamaguiElement>(null);
  const editing = draft !== null;
  const wasEditing = useRef(false);
  const upButton = useRef<TamaguiElement>(null);
  const downButton = useRef<TamaguiElement>(null);
  const movedBy = useRef<-1 | 1 | null>(null);
  const hue = lifeAreaHue(area.hueToken);

  // A move re-renders the list, which drops keyboard focus: put it back on the arrow that was used,
  // or on the other arrow once the area reaches the top or bottom of its domain.
  useEffect(() => {
    const direction = movedBy.current;
    if (direction === null) return;
    movedBy.current = null;
    const same = direction < 0 ? (canMoveUp ? upButton : downButton) : canMoveDown ? downButton : upButton;
    same.current?.focus();
  }, [area.sortOrder, canMoveUp, canMoveDown]);

  const move = (direction: -1 | 1) => {
    movedBy.current = direction;
    onMove(direction);
  };

  // Keyboard focus follows the rename: into the field when it opens, back to Rename when it closes.
  useEffect(() => {
    if (editing) renameField.current?.focus();
    else if (wasEditing.current) renameButton.current?.focus();
    wasEditing.current = editing;
  }, [editing]);

  if (draft !== null) {
    return (
      <li className="life-areas-row">
        <form
          className="life-areas-rename"
          aria-label={`Rename ${area.name}`}
          onSubmit={(event) => {
            event.preventDefault();
            if (!draft.trim() || draft.trim() === area.name) {
              setDraft(null);
              return;
            }
            void onRename(draft.trim()).then((saved) => saved && setDraft(null));
          }}
        >
          <GemTextField
            label={`New name for ${area.name}`}
            value={draft}
            width="medium"
            ref={renameField}
            onChange={(event: ChangeEvent<HTMLInputElement>) => setDraft(event.target.value)}
            onKeyDown={(event: { key: string }) => event.key === "Escape" && setDraft(null)}
          />
          <GemButton type="submit">Save</GemButton>
          <GemButton type="button" variant="quiet" tone="secondary" onClick={() => setDraft(null)}>
            Cancel
          </GemButton>
        </form>
      </li>
    );
  }

  return (
    <li className="life-areas-row">
      <span className="life-areas-dot" aria-hidden="true" style={hue ? { background: hue } : undefined} />
      <span className="life-areas-name">{area.name}</span>
      <GSelectField
        wireframe
        width="short"
        showLabel={false}
        label={`Hue for ${area.name}`}
        value={area.hueToken ?? none}
        options={[
          { value: none, label: "No hue" },
          ...lifeAreaHues.map((option) => ({ value: option.token, label: option.label })),
        ]}
        onChange={(value) => onHue(value === none ? "" : value)}
      />
      <span className="life-areas-actions">
        <GemButton
          variant="quiet"
          tone="secondary"
          ref={upButton}
          aria-label={`Move ${area.name} up`}
          disabled={!canMoveUp}
          onClick={() => move(-1)}
        >
          ↑
        </GemButton>
        <GemButton
          variant="quiet"
          tone="secondary"
          ref={downButton}
          aria-label={`Move ${area.name} down`}
          disabled={!canMoveDown}
          onClick={() => move(1)}
        >
          ↓
        </GemButton>
        <GemButton
          ref={renameButton}
          variant="quiet"
          tone="secondary"
          aria-label={`Rename ${area.name}`}
          onClick={() => setDraft(area.name)}
        >
          Rename
        </GemButton>
        <GemButton variant="quiet" tone="secondary" aria-label={`Archive ${area.name}`} onClick={onArchive}>
          Archive
        </GemButton>
      </span>
    </li>
  );
}
