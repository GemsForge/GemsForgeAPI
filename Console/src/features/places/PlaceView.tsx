import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { X } from "lucide-react";
import { GemButton, GSelectField } from "@gemsforge/ui-tamagui";
import {
  placePathText,
  useCreatePlaceMutation,
  useEnsurePlaceRelationMutation,
  usePatchPlaceMutation,
  usePlaceContentsQuery,
  usePlaceRemovalQuery,
  usePlacesQuery,
  useRemovePlaceMutation,
} from "@gemsforge/engine/data/placeQueries";
import { useRemoveRecordLinkMutation } from "@gemsforge/engine/data/relationQueries";
import { useTablesQuery } from "@gemsforge/engine/data/tableRegistryQueries";
import { isPlacesTable } from "@gemsforge/engine/features/workspace/workspaceTargets";
import { WorkspaceDialog } from "@gemsforge/engine/features/workspace/WorkspaceDialog";
import type { Place, PlaceItem, TableRelation } from "@gemsforge/engine/types";
import { AttachmentControl } from "../../components/AttachmentControl";
import { RecordLinkPicker } from "../workspace/RelationDialogs";
import { countOf, linkedRecordName, recordPath } from "../workspace/relationText";
import { WireframeSystemPage } from "../workspace/WireframeSystemPages";
import { AddPlaceForm } from "./AddPlaceForm";
import { FloorPlan } from "./FloorPlan";
import { PlaceBranch } from "./PlacesView";
import { PlaceDetails } from "./PlaceDetails";
import { detailsID, placeErrorMessage, placePath } from "./placeText";

/** One place (#709): where it is, what it holds, and its floor plan. */
export function PlaceView() {
  const { placeID = "" } = useParams();
  const query = usePlacesQuery();
  const place = query.data?.find((item) => item.placeID === placeID);
  if (place && query.data) return <PlacePage key={placeID} place={place} places={query.data} />;
  return (
    <WireframeSystemPage title="Place" description="Where things are kept." count={0} showCount={false}>
      {query.isPending ? (
        <p role="status">Loading this place…</p>
      ) : (
        <section className="wireframe-empty-state">
          <strong>{query.isError ? "This place could not be loaded" : "This place isn't here any more"}</strong>
          <p role={query.isError ? "alert" : undefined}>
            {query.isError ? placeErrorMessage(query.error) : "It may have been deleted."}
          </p>
          <Link to="/places">All places</Link>
        </section>
      )}
    </WireframeSystemPage>
  );
}

function PlacePage({ place, places }: { place: Place; places: readonly Place[] }) {
  const contents = usePlaceContentsQuery(place.placeID);
  const patch = usePatchPlaceMutation();
  const create = useCreatePlaceMutation();
  const removeLink = useRemoveRecordLinkMutation();
  const navigate = useNavigate();
  const [status, setStatus] = useState<Status | null>(null);
  // Kept beside Save, which can be far below the messages at the top of the page.
  const [saved, setSaved] = useState<Status | null>(null);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState(false);
  const inside = places.filter((other) => other.parentPlaceID === place.placeID);
  const items = contents.data?.items ?? [];
  const files = contents.data?.files ?? [];
  const tables = [...new Map(items.map((item) => [item.tableID, item.tableTitle]))];
  const total = items.length + files.length;

  // Edit in a list opens the page at Details (#822). What's here loads above them, so wait for it. The
  // timer lets the app shell take focus for the new screen first.
  const { hash, key } = useLocation();
  const toDetails = hash === `#${detailsID}` && !contents.isPending;
  useEffect(() => {
    if (!toDetails) return;
    const timer = setTimeout(() => {
      const heading = document.getElementById(detailsID);
      heading?.focus({ preventScroll: true });
      heading?.scrollIntoView?.({ block: "start" });
    });
    return () => clearTimeout(timer);
  }, [toDetails, key]);

  const run = async (success: string, action: () => Promise<unknown>, tell = setStatus) => {
    try {
      await action();
      tell({ message: success });
      return true;
    } catch (error) {
      tell({ message: placeErrorMessage(error), error: true });
      return false;
    }
  };
  const change = (value: Parameters<typeof patch.mutateAsync>[0]["patch"]) =>
    patch.mutateAsync({ placeID: place.placeID, patch: value });
  const attach = (field: "photoFileID" | "floorPlanFileID") => async (file: { id: string } | null) => {
    await change({ [field]: file?.id ?? "" });
  };

  return (
    <WireframeSystemPage
      title={place.name}
      description={place.notes ?? "Where things are kept."}
      count={total}
      countLabel={{ singular: "thing here", plural: "things here" }}
    >
      <nav aria-label="Path">
        <ol className="places-path">
          <li>
            <Link to="/places">Places</Link>
          </li>
          {place.path.map((step) => (
            <li key={step.placeID}>
              {step.placeID === place.placeID ? (
                <span aria-current="page">{step.name}</span>
              ) : (
                <Link to={placePath(step.placeID)}>{step.name}</Link>
              )}
            </li>
          ))}
        </ol>
      </nav>
      <StatusLines status={status} otherwise={contents.isError ? placeErrorMessage(contents.error) : ""} />

      <section className="life-areas-domain" aria-labelledby="place-contents">
        <h3 id="place-contents" className="life-areas-heading" tabIndex={-1}>
          What&rsquo;s here
        </h3>
        {contents.isPending ? <p role="status">Loading what&rsquo;s here…</p> : null}
        {contents.data && total === 0 ? (
          <p className="life-areas-hint">Nothing is linked to this place, or to a place inside it, yet.</p>
        ) : null}
        {tables.map(([tableID, title]) => (
          <div key={tableID} className="places-group">
            <h4>{title}</h4>
            <ul className="life-areas-list">
              {items
                .filter((item) => item.tableID === tableID)
                .map((item) => (
                  <ItemRow
                    key={`${item.linkID}-${item.placeID}`}
                    item={item}
                    here={place.placeID}
                    disabled={removeLink.isPending}
                    onRemove={() =>
                      void run(`${itemName(item)} is no longer in ${item.path.at(-1)?.name}.`, () =>
                        removeLink.mutateAsync({ relationID: item.relationID, linkID: item.linkID }),
                      ).then((done) => done && document.getElementById("place-contents")?.focus())
                    }
                  />
                ))}
            </ul>
          </div>
        ))}
        {files.length ? (
          <div className="places-group">
            <h4>Paper originals</h4>
            <ul className="life-areas-list">
              {files.map((file) => (
                <li className="life-areas-row" key={file.fileID}>
                  <span className="life-areas-name">{file.fileName || "Unnamed file"}</span>
                  {file.placeID === place.placeID ? null : <PathNote item={file} />}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        <div className="places-actions">
          <GemButton id="place-add-things" tone="secondary" aria-haspopup="dialog" onClick={() => setAdding(true)}>
            Add things here
          </GemButton>
        </div>
      </section>

      <section className="life-areas-domain" aria-labelledby="place-inside">
        <h3 id="place-inside" className="life-areas-heading">
          Places inside
        </h3>
        {inside.length ? (
          <PlaceBranch places={places} parentID={place.placeID} />
        ) : (
          <p className="life-areas-hint">None yet.</p>
        )}
        <AddPlaceForm
          places={places}
          parent={place}
          pending={create.isPending}
          onAdd={(payload) => run(`Added ${payload.name}.`, () => create.mutateAsync(payload))}
        />
      </section>

      <section className="life-areas-domain" aria-labelledby={detailsID}>
        <h3 id={detailsID} className="life-areas-heading" tabIndex={-1}>
          Details
        </h3>
        <PlaceDetails
          place={place}
          places={places}
          pending={patch.isPending}
          onSave={(value) => {
            setSaved(null);
            return run("Saved.", () => change(value), setSaved);
          }}
        />
        <StatusLines status={saved} />
      </section>

      <section className="life-areas-domain" aria-labelledby="place-plan">
        <h3 id="place-plan" className="life-areas-heading">
          Floor plan
        </h3>
        {place.floorPlanFileID ? (
          <FloorPlan
            key={place.floorPlanFileID}
            place={place}
            inside={inside}
            onPin={(child, pin) =>
              run(pin ? `Pinned ${child.name}.` : `${child.name} is off the plan.`, () =>
                patch.mutateAsync({ placeID: child.placeID, patch: pin ? { pin } : { clearPin: true } }),
              )
            }
          />
        ) : null}
        <details className="places-file">
          <summary>{place.floorPlanFileID ? "Change the floor plan" : "Add a floor plan"}</summary>
          <AttachmentControl
            fileMetadataID={place.floorPlanFileID}
            ownerType="LifePlaces"
            ownerID={place.placeID}
            label="Floor plan"
            onAttach={attach("floorPlanFileID")}
          />
        </details>
      </section>

      <section className="life-areas-domain" aria-labelledby="place-photo">
        <h3 id="place-photo" className="life-areas-heading">
          Photo
        </h3>
        <AttachmentControl
          fileMetadataID={place.photoFileID}
          ownerType="LifePlaces"
          ownerID={place.placeID}
          label="Place photo"
          onAttach={attach("photoFileID")}
        />
      </section>

      <div className="places-actions">
        <GemButton variant="quiet" tone="secondary" aria-haspopup="dialog" onClick={() => setRemoving(true)}>
          Delete this place
        </GemButton>
      </div>
      {adding ? <AddThingsDialog place={place} onClose={() => setAdding(false)} /> : null}
      {removing ? (
        <DeletePlaceDialog
          place={place}
          onClose={() => setRemoving(false)}
          onDeleted={() =>
            navigate(place.parentPlaceID ? placePath(place.parentPlaceID) : "/places", { replace: true })
          }
        />
      ) : null}
    </WireframeSystemPage>
  );
}

type Status = { message: string; error?: boolean };

/** Both lines stay on the page so a screen reader announces what they come to say. */
function StatusLines({ status, otherwise = "" }: { status: Status | null; otherwise?: string }) {
  return (
    <>
      <p className="life-areas-status" role="status">
        {status && !status.error ? status.message : ""}
      </p>
      <p className="life-areas-status is-error" role="alert">
        {status?.error ? status.message : otherwise}
      </p>
    </>
  );
}

const itemName = (item: PlaceItem) => linkedRecordName({ recordID: item.recordID, title: item.title ?? null });

function PathNote({ item }: { item: Pick<PlaceItem, "path"> }) {
  return <span className="places-kind">{placePathText(item.path)}</span>;
}

function ItemRow({
  item,
  here,
  disabled,
  onRemove,
}: {
  item: PlaceItem;
  here: string;
  disabled: boolean;
  onRemove: () => void;
}) {
  return (
    <li className="life-areas-row">
      <Link className="life-areas-name" to={recordPath(item.tableName, item.recordID)}>
        {itemName(item)}
      </Link>
      {item.placeID === here ? null : <PathNote item={item} />}
      <button
        type="button"
        className="record-relation-icon-button"
        aria-label={`Take ${itemName(item)} out of ${item.path.at(-1)?.name ?? "this place"}`}
        title="Take out"
        disabled={disabled}
        onClick={onRemove}
      >
        <X size={14} aria-hidden="true" />
      </button>
    </li>
  );
}

/** Chooses a table, then hands over to the usual record picker for the table's Place relation (#700). */
function AddThingsDialog({ place, onClose }: { place: Place; onClose: () => void }) {
  const tables = useTablesQuery();
  const ensure = useEnsurePlaceRelationMutation();
  const [relation, setRelation] = useState<TableRelation | null>(null);
  const choices = (tables.data ?? []).filter((table) => !isPlacesTable(table.physicalName));
  const [chosen, setChosen] = useState<string | null>(null);
  const tableID =
    chosen ?? choices.find((table) => table.physicalName === "HomeInventory")?.tableID ?? choices[0]?.tableID ?? "";

  if (relation)
    return (
      <RecordLinkPicker
        relation={relation}
        recordID={place.placeID}
        recordName={place.name}
        onClose={onClose}
        fallbackFocus={() => document.getElementById("place-add-things")}
      />
    );
  return (
    <WorkspaceDialog
      title={`Add things to ${place.name}`}
      description="Choose the table they are in. The first time, this adds a Place relation to it."
      onClose={onClose}
    >
      <GSelectField
        wireframe
        width="medium"
        label="Table"
        value={tableID}
        options={choices.map((table) => ({ value: table.tableID, label: table.title }))}
        onChange={setChosen}
      />
      {ensure.isError || tables.isError ? (
        <p className="wireframe-value-save-error" role="alert">
          {placeErrorMessage(ensure.error ?? tables.error)}
        </p>
      ) : null}
      <div className="wireframe-property-details-actions">
        <GemButton
          disabled={!tableID || ensure.isPending}
          onClick={() => ensure.mutate(tableID, { onSuccess: setRelation })}
        >
          Choose records
        </GemButton>
      </div>
    </WorkspaceDialog>
  );
}

function DeletePlaceDialog({
  place,
  onClose,
  onDeleted,
}: {
  place: Place;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const removal = usePlaceRemovalQuery(place.placeID);
  const remove = useRemovePlaceMutation();
  const count = removal.data?.linkCount ?? 0;
  const blocked = (removal.data?.childCount ?? 0) > 0;
  return (
    <WorkspaceDialog
      title={`Delete ${place.name}?`}
      description="The things in it, its files and its pictures stay. This can't be undone."
      onClose={onClose}
    >
      {removal.data ? (
        <p>
          {blocked
            ? `${place.name} has ${countOf(removal.data.childCount, "place")} inside it. Move or delete them first.`
            : count
              ? `${countOf(count, "link")} to this place will go.`
              : "Nothing is linked to it."}
        </p>
      ) : null}
      {removal.isError || remove.isError ? (
        <p className="wireframe-value-save-error" role="alert">
          {placeErrorMessage(remove.error ?? removal.error)}
        </p>
      ) : null}
      <div className="wireframe-property-details-actions">
        <GemButton variant="quiet" tone="secondary" onClick={onClose}>
          Cancel
        </GemButton>
        <GemButton
          disabled={!removal.data || blocked || remove.isPending}
          onClick={() =>
            remove.mutate(
              { placeID: place.placeID, expectedLinkCount: count },
              { onSuccess: onDeleted, onError: () => void removal.refetch() },
            )
          }
        >
          Delete place
        </GemButton>
      </div>
    </WorkspaceDialog>
  );
}
