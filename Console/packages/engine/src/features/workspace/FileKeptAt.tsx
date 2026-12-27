import { GSelectField } from "@gemsforge/ui-tamagui";
import { APIError } from "../../api";
import { placePathText, useFilePlaceMutation, useFilePlaceQuery, usePlacesQuery } from "../../data/placeQueries";

/** GSelectField can't hold an empty value, so "no place" uses this. */
const none = "none";

/** Where a file's paper original is kept, as one of the owner's places (#709). */
export function FileKeptAt({ fileID, name }: { fileID: string; name: string }) {
  const kept = useFilePlaceQuery(fileID);
  const places = usePlacesQuery();
  const change = useFilePlaceMutation(fileID);
  // Nothing to choose from yet, or a database without places: the file works as before.
  if (!kept.data || !places.data?.length) return null;
  const options = places.data
    .map((place) => ({ value: place.placeID, label: placePathText(place.path) }))
    .sort((left, right) => left.label.localeCompare(right.label));
  return (
    <section className="file-original" aria-label={`Paper original of ${name}`}>
      <h3>Paper original</h3>
      <GSelectField
        wireframe
        width="medium"
        label="Kept at"
        value={kept.data.placeID ?? none}
        options={[{ value: none, label: "No place" }, ...options]}
        onChange={(value) => change.mutate(value === none ? "" : value)}
      />
      <p role="status">
        {change.isSuccess ? (kept.data.placeID ? `Kept at ${placePathText(kept.data.path)}.` : "No place now.") : ""}
      </p>
      {change.isError ? (
        <p role="alert">
          {change.error instanceof APIError && change.error.status !== 500
            ? change.error.message
            : "That didn't work. Try again."}
        </p>
      ) : null}
    </section>
  );
}
