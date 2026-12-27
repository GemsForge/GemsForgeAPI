import { useId, useState, type ChangeEvent, type FormEvent } from "react";
import { GemButton, GemTextField, GSelectField } from "@gemsforge/ui-tamagui";
import type { Place, PlaceKind, PlaceWrite } from "@gemsforge/engine/types";
import { none, placeKinds, placeOptions } from "./placeText";

/**
 * Adds a place. On a place's own page `parent` is fixed; on the Places page the owner chooses it.
 * Its title says the fields are for a new place, not for one already in the list (#822).
 */
export function AddPlaceForm({
  places,
  parent,
  pending,
  onAdd,
}: {
  places: readonly Place[];
  parent?: Place;
  pending: boolean;
  onAdd: (payload: PlaceWrite & { name: string }) => Promise<boolean>;
}) {
  const titleID = useId();
  const Title = parent ? "h4" : "h3";
  const [name, setName] = useState("");
  const [kind, setKind] = useState<PlaceKind>(parent || places.length ? "room" : "home");
  const [parentID, setParentID] = useState(none);
  const [error, setError] = useState<string | undefined>();
  // A chosen parent can be deleted while the form is open.
  const inside = places.some((place) => place.placeID === parentID) ? parentID : none;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) {
      setError("Enter a name.");
      return;
    }
    setError(undefined);
    const parentPlaceID = parent?.placeID ?? (inside === none ? undefined : inside);
    if (await onAdd({ name: name.trim(), kind, ...(parentPlaceID ? { parentPlaceID } : {}) })) setName("");
  };

  return (
    <form
      className="life-areas-add places-add"
      noValidate
      onSubmit={(event) => void submit(event)}
      aria-labelledby={titleID}
    >
      <Title id={titleID} className="life-areas-heading">
        {parent ? `Add a new place inside ${parent.name}` : "Add a new place"}
      </Title>
      <GemTextField
        label="Place name"
        value={name}
        width="medium"
        required
        error={error}
        onChange={(event: ChangeEvent<HTMLInputElement>) => setName(event.target.value)}
      />
      <GSelectField
        wireframe
        width="short"
        label="Kind"
        value={kind}
        options={placeKinds}
        onChange={(value) => setKind(value as PlaceKind)}
      />
      {parent ? null : (
        <GSelectField
          wireframe
          width="medium"
          label="Inside"
          value={inside}
          options={[{ value: none, label: "Nothing (top level)" }, ...placeOptions(places)]}
          onChange={setParentID}
        />
      )}
      <GemButton type="submit" disabled={pending}>
        {pending ? "Adding…" : "Add place"}
      </GemButton>
    </form>
  );
}
