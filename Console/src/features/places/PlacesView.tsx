import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ChevronRight } from "lucide-react";
import { GemButton } from "@gemsforge/ui-tamagui";
import { useCreatePlaceMutation, usePlacesQuery } from "@gemsforge/engine/data/placeQueries";
import type { Place } from "@gemsforge/engine/types";
import { WireframeSystemPage } from "../workspace/WireframeSystemPages";
import { AddPlaceForm } from "./AddPlaceForm";
import { kindLabel, placeDetailsPath, placeErrorMessage, placePath } from "./placeText";

/** Places inside one parent, as nested lists. It needs no floor plan and no pointer. */
export function PlaceBranch({ places, parentID }: { places: readonly Place[]; parentID: string | null }) {
  const inside = places.filter((place) => (place.parentPlaceID ?? null) === parentID);
  return inside.length ? (
    <ul className="places-tree">
      {inside.map((place) => (
        <PlaceRow key={place.placeID} place={place} places={places} />
      ))}
    </ul>
  ) : null;
}

function PlaceRow({ place, places }: { place: Place; places: readonly Place[] }) {
  const [open, setOpen] = useState(true);
  const navigate = useNavigate();
  const hasPlaces = places.some((other) => other.parentPlaceID === place.placeID);
  return (
    <li>
      <div className="places-row">
        {hasPlaces ? (
          <button
            type="button"
            className="places-toggle"
            aria-expanded={open}
            aria-label={`Places inside ${place.name}`}
            onClick={() => setOpen(!open)}
          >
            <ChevronRight size={16} aria-hidden="true" />
          </button>
        ) : (
          <span className="places-toggle" aria-hidden="true" />
        )}
        <Link to={placePath(place.placeID)}>{place.name}</Link>
        <span className="places-kind">{kindLabel(place.kind)}</span>
        <GemButton
          density="compact"
          tone="secondary"
          aria-label={`Edit ${place.name}`}
          onClick={() => navigate(placeDetailsPath(place.placeID))}
        >
          Edit
        </GemButton>
      </div>
      {open ? <PlaceBranch places={places} parentID={place.placeID} /> : null}
    </li>
  );
}

/** Every place as a tree (#709): Home, then its rooms, their furniture and what's inside that. */
export function PlacesView() {
  const query = usePlacesQuery();
  const create = useCreatePlaceMutation();
  const [added, setAdded] = useState("");
  const places = query.data ?? [];

  return (
    <WireframeSystemPage
      title="Places"
      description="Where things are kept, from your home down to a drawer."
      count={places.length}
      countLabel={{ singular: "place", plural: "places" }}
    >
      <p className="life-areas-status" role="status">
        {query.isPending ? "Loading places…" : added}
      </p>
      <p className="life-areas-status is-error" role="alert">
        {query.isError ? placeErrorMessage(query.error) : create.isError ? placeErrorMessage(create.error) : ""}
      </p>
      {query.data ? (
        <>
          <AddPlaceForm
            places={places}
            pending={create.isPending}
            onAdd={async (payload) => {
              setAdded("");
              try {
                const place = await create.mutateAsync(payload);
                setAdded(`Added ${place.name}.`);
                return true;
              } catch {
                return false;
              }
            }}
          />
          {places.length ? (
            <nav className="life-areas-domain" aria-label="Places">
              <PlaceBranch places={places} parentID={null} />
            </nav>
          ) : (
            <section className="wireframe-empty-state">
              <strong>No places yet</strong>
              <p>Add your home first, then its rooms, their furniture, and the drawers and boxes inside.</p>
            </section>
          )}
          <p className="life-areas-hint places-foot">
            <Link to="/places/match-locations">Match Home Inventory locations to places</Link>
          </p>
        </>
      ) : null}
    </WireframeSystemPage>
  );
}
