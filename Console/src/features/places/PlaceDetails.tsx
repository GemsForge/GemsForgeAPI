import { useState, type ChangeEvent, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { GemButton, GemTextField, GSelectField } from "@gemsforge/ui-tamagui";
import type { Place, PlaceKind, PlaceWrite } from "@gemsforge/engine/types";
import { none, placeKinds, placeOptions } from "./placeText";

/** The avatar app's rooms that have objects to click. Their scene files say which. */
export const avatarRooms = ["my-space"];

type RoomObject = { value: string; label: string; group: string };

/** Every object in the avatar's rooms, read from the same scene files the avatar app draws. */
function useRoomObjects() {
  return useQuery({
    queryKey: ["avatar-room-objects"],
    staleTime: Infinity,
    retry: false,
    queryFn: async ({ signal }): Promise<RoomObject[]> => {
      const rooms = await Promise.all(
        avatarRooms.map(async (room) => {
          const response = await fetch(`${import.meta.env.BASE_URL}gem-life/${room}/scene.json`, { signal });
          if (!response.ok) throw new Error(`The ${room} room could not be read.`);
          const scene = (await response.json()) as { title: string; objects: { id: string; label: string }[] };
          return scene.objects.map(({ id, label }) => ({ value: `${room}/${id}`, label, group: scene.title }));
        }),
      );
      return rooms.flat();
    },
  });
}

/** A place's own fields. Nothing is saved until Save. */
export function PlaceDetails({
  place,
  places,
  pending,
  onSave,
}: {
  place: Place;
  places: readonly Place[];
  pending: boolean;
  onSave: (patch: PlaceWrite) => Promise<boolean>;
}) {
  const savedRoom = place.sceneID && place.sceneObjectID ? `${place.sceneID}/${place.sceneObjectID}` : none;
  // Only what the owner changed is kept here, so a change made in another window still shows.
  const [draft, setDraft] = useState<{
    name?: string;
    kind?: PlaceKind;
    parent?: string;
    room?: string;
    notes?: string;
  }>({});
  const [error, setError] = useState<string | undefined>();
  const rooms = useRoomObjects();
  const name = draft.name ?? place.name;
  const room = draft.room ?? savedRoom;
  const roomOptions = [
    { value: none, label: "No room object" },
    ...(rooms.data ?? []),
    ...(room !== none && !rooms.data?.some((option) => option.value === room) ? [{ value: room, label: room }] : []),
  ];

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) {
      setError("Enter a name.");
      return;
    }
    setError(undefined);
    const patch: PlaceWrite = {};
    if (draft.name !== undefined) patch.name = name.trim();
    if (draft.kind) patch.kind = draft.kind;
    if (draft.parent) patch.parentPlaceID = draft.parent === none ? "" : draft.parent;
    if (draft.notes !== undefined) patch.notes = draft.notes;
    if (draft.room) {
      const [sceneID, sceneObjectID] = draft.room === none ? ["", ""] : draft.room.split("/");
      Object.assign(patch, { sceneID, sceneObjectID });
    }
    // Whatever was typed while this saved stays, still unsaved.
    if (await onSave(patch))
      setDraft((now) =>
        Object.fromEntries(
          Object.entries(now).filter(([field, value]) => value !== draft[field as keyof typeof draft]),
        ),
      );
  };

  return (
    <form className="places-details" noValidate aria-label="Details" onSubmit={(event) => void submit(event)}>
      <GemTextField
        label="Name"
        value={name}
        width="medium"
        required
        error={error}
        onChange={(event: ChangeEvent<HTMLInputElement>) => setDraft({ ...draft, name: event.target.value })}
      />
      <GSelectField
        wireframe
        width="short"
        label="Kind"
        value={draft.kind ?? place.kind}
        options={placeKinds}
        onChange={(kind) => setDraft({ ...draft, kind: kind as PlaceKind })}
      />
      <GSelectField
        wireframe
        width="medium"
        label="Inside"
        value={draft.parent ?? place.parentPlaceID ?? none}
        options={[{ value: none, label: "Nothing (top level)" }, ...placeOptions(places, place.placeID)]}
        onChange={(parent) => setDraft({ ...draft, parent })}
      />
      <GSelectField
        wireframe
        width="medium"
        label="Avatar room object"
        value={room}
        options={roomOptions}
        onChange={(next) => setDraft({ ...draft, room: next })}
      />
      <label className="places-notes">
        <span>Notes</span>
        <textarea
          rows={3}
          value={draft.notes ?? place.notes ?? ""}
          onChange={(event) => setDraft({ ...draft, notes: event.target.value })}
        />
      </label>
      {room !== none ? (
        <p className="life-areas-hint">Clicking it in the avatar room opens this place instead of its usual page.</p>
      ) : null}
      <GemButton type="submit" disabled={pending || Object.keys(draft).length === 0}>
        {pending ? "Saving…" : "Save"}
      </GemButton>
    </form>
  );
}
