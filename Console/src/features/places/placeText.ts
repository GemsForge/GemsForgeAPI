import { APIError } from "@gemsforge/engine/api";
import { presentError } from "@gemsforge/engine/components/errorPresentation";
import { placePathText } from "@gemsforge/engine/data/placeQueries";
import type { Place, PlaceKind } from "@gemsforge/engine/types";

/** GSelectField can't hold an empty value, so "nothing chosen" uses this. */
export const none = "none";

export const placeKinds: { value: PlaceKind; label: string }[] = [
  { value: "home", label: "Home" },
  { value: "floor", label: "Floor" },
  { value: "room", label: "Room" },
  { value: "furniture", label: "Furniture" },
  { value: "container", label: "Container" },
  { value: "other", label: "Other" },
];
export const kindLabel = (kind: PlaceKind) => placeKinds.find((option) => option.value === kind)?.label ?? kind;

export const placePath = (placeID: string) => `/places/${encodeURIComponent(placeID)}`;

/** The heading of a place's own fields, and the end of the address that opens the page there. */
export const detailsID = "place-details";
export const placeDetailsPath = (placeID: string) => `${placePath(placeID)}#${detailsID}`;

/** The API's own reason says what to fix, such as a place that can't go inside itself. */
export function placeErrorMessage(error: unknown) {
  return error instanceof APIError && (error.status === 503 || (error.status >= 400 && error.status < 500))
    ? error.message
    : presentError(error).message;
}

/** Every place by its full path, leaving out `within` and everything inside it. */
export function placeOptions(places: readonly Place[], within?: string) {
  return places
    .filter((place) => !place.path.some((step) => step.placeID === within))
    .map((place) => ({ value: place.placeID, label: placePathText(place.path) }))
    .sort((left, right) => left.label.localeCompare(right.label, undefined, { numeric: true }));
}
