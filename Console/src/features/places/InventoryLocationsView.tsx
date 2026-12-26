import { useState } from "react";
import { Link } from "react-router-dom";
import { GemButton, GSelectField } from "@gemsforge/ui-tamagui";
import {
  useInventoryLocationsQuery,
  useMatchInventoryLocationsMutation,
  usePlacesQuery,
} from "@gemsforge/engine/data/placeQueries";
import { countOf } from "../workspace/relationText";
import { WireframeSystemPage } from "../workspace/WireframeSystemPages";
import { none, placeErrorMessage, placeOptions } from "./placeText";

/**
 * Matches the location typed on each Home Inventory item to a place (#709). Nothing changes until the
 * owner moves the approved ones, which backs up the database first and leaves the typed text alone.
 */
export function InventoryLocationsView() {
  const locations = useInventoryLocationsQuery();
  const places = usePlacesQuery();
  const move = useMatchInventoryLocationsMutation();
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const groups = locations.data?.groups ?? [];
  const options = [{ value: none, label: "Leave as it is" }, ...placeOptions(places.data ?? [])];
  const placeFor = (location: string, suggested?: string | null) => chosen[location] ?? suggested ?? none;
  const matches = groups
    .map((group) => ({
      location: group.location,
      placeID: placeFor(group.location, group.suggestedPlaceID),
      recordIDs: group.items.map((item) => item.recordID),
    }))
    .filter((match) => match.placeID !== none);
  const itemCount = matches.reduce((total, match) => total + match.recordIDs.length, 0);
  const error = locations.error ?? places.error;

  return (
    <WireframeSystemPage
      title="Match Home Inventory locations"
      description="Choose the place for each location you typed. The text stays on the item as a note."
      count={groups.length}
      countLabel={{ singular: "location", plural: "locations" }}
    >
      <nav aria-label="Path">
        <ol className="places-path">
          <li>
            <Link to="/places">Places</Link>
          </li>
          <li>
            <span aria-current="page">Match Home Inventory locations</span>
          </li>
        </ol>
      </nav>
      <p className="life-areas-status" role="status">
        {locations.isPending
          ? "Loading locations…"
          : move.data
            ? `Moved ${countOf(move.data.linkedItemCount, "item")}. Backup: ${move.data.backupFileName}`
            : ""}
      </p>
      <p className="life-areas-status is-error" role="alert">
        {error ? placeErrorMessage(error) : move.isError ? placeErrorMessage(move.error) : ""}
      </p>
      {locations.data && groups.length === 0 ? (
        <section className="wireframe-empty-state">
          <strong>Nothing to match</strong>
          <p>Every item with a location has a place.</p>
        </section>
      ) : null}
      {groups.length && places.data ? (
        <>
          <ul className="life-areas-list life-areas-domain">
            {groups.map((group) => (
              <li className="life-areas-row" key={group.location}>
                <div className="life-areas-name">
                  {group.location}
                  <p className="life-areas-hint">{group.items.map((item) => item.title).join(", ")}</p>
                </div>
                <GSelectField
                  wireframe
                  width="medium"
                  showLabel={false}
                  label={`Place for ${group.location}`}
                  value={placeFor(group.location, group.suggestedPlaceID)}
                  options={options}
                  onChange={(value) => setChosen({ ...chosen, [group.location]: value })}
                />
              </li>
            ))}
          </ul>
          {locations.data?.canBackUp ? null : (
            <p className="life-areas-hint">
              A backup must come first, and no backup folder is set up for this database, so nothing can be moved yet.
            </p>
          )}
          <div className="places-actions">
            <GemButton
              disabled={!matches.length || !locations.data?.canBackUp || move.isPending}
              onClick={() =>
                move.mutate(matches, { onSuccess: () => setChosen({}), onError: () => void locations.refetch() })
              }
            >
              {move.isPending ? "Backing up and moving…" : `Back up and move ${countOf(itemCount, "item")}`}
            </GemButton>
          </div>
        </>
      ) : null}
    </WireframeSystemPage>
  );
}
