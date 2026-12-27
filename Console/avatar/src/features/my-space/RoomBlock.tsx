import { useSearchParams } from "react-router-dom";
import { usePlacesQuery } from "@gemsforge/engine/data/placeQueries";
import { useNow } from "@gemsforge/engine/hooks/useNow";
import { gemLifeAssetUrl } from "../gem-life/assets";
import { RoomTopBar } from "../gem-life/RoomTopBar";
import { useSceneQuery, withPlaces, type Scene } from "../gem-life/scene";
import { SceneList, SceneStage, type SceneStageProps } from "../gem-life/SceneStage";
import { useAvatarManifestQuery } from "../my-gem/avatarManifest";

/**
 * The avatar for a scene: its picture for that room if it has one, else its still. A room works without it, so a missing manifest only hides the avatar.
 * A local avatar (#763) may not have the outfit the scene names, so it wears its default outfit then.
 */
function useSceneAvatar(scene: Scene | undefined): SceneStageProps["avatar"] {
  const manifest = useAvatarManifestQuery().data;
  if (!manifest || !scene?.avatar) return undefined;
  const wearing = (outfitId: string | undefined) => manifest.outfits.find(({ id }) => id === outfitId);
  const outfit = wearing(scene.avatar.outfit) ?? wearing(manifest.default_outfit);
  if (!outfit) return undefined;
  const pictures = outfit.room_pictures?.[scene.id];
  return {
    src: gemLifeAssetUrl(outfit.still.relative_path),
    alt: `Your Gem, wearing ${outfit.label}`,
    roomPictures: pictures && {
      desktop: gemLifeAssetUrl(pictures.desktop.relative_path),
      phone: gemLifeAssetUrl(pictures.phone.relative_path),
    },
  };
}

/** My Space's room (#630): a picture whose objects open the workspace, or the same objects as a list. */
export function RoomBlock() {
  const query = useSceneQuery("my-space");
  // Without places, or when they can't be read, every object opens what the scene file says.
  const places = usePlacesQuery();
  const room = query.data && withPlaces(query.data, places.data ?? []);
  const now = useNow();
  const [search, setSearch] = useSearchParams();
  const listView = search.get("view") === "list";
  const avatar = useSceneAvatar(query.data?.scene);

  const showList = (next: boolean) =>
    setSearch(
      (current) => {
        const params = new URLSearchParams(current);
        if (next) params.set("view", "list");
        else params.delete("view");
        return params;
      },
      { replace: true },
    );

  return (
    <section className="gem-room" aria-label="Room">
      {room ? (
        <div className="gem-room-main">
          <RoomTopBar scene={room.scene} now={now}>
            <div className="gem-room-views" role="group" aria-label="View">
              <button
                type="button"
                className="gem-room-button"
                aria-pressed={!listView}
                onClick={() => showList(false)}
              >
                Room
              </button>
              <button type="button" className="gem-room-button" aria-pressed={listView} onClick={() => showList(true)}>
                List
              </button>
            </div>
          </RoomTopBar>
          {listView ? <SceneList scene={room.scene} /> : <SceneStage {...room} avatar={avatar} />}
        </div>
      ) : query.error ? (
        <div className="gem-room-main" role="alert">
          <p>This room couldn&apos;t be loaded.</p>
          <button type="button" className="secondary-button" onClick={() => void query.refetch()}>
            Try again
          </button>
        </div>
      ) : (
        <p className="gem-room-main" role="status">
          Opening the room…
        </p>
      )}
    </section>
  );
}
