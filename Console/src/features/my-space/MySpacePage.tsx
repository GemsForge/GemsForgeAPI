import { useSearchParams } from "react-router-dom";
import { useNow } from "@gemsforge/engine/hooks/useNow";
import { gemLifeAssetUrl } from "../gem-life/assets";
import { RoomTopBar } from "../gem-life/RoomTopBar";
import { useSceneQuery, type Scene } from "../gem-life/scene";
import { SceneList, SceneStage, type SceneStageProps } from "../gem-life/SceneStage";
import { useAvatarManifestQuery } from "../my-gem/avatarManifest";
import { TodayPanel } from "./TodayPanel";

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

/** My Space (#630): a room whose objects open the Workspace, with today's records beside it. */
export function MySpacePage() {
  const query = useSceneQuery("my-space");
  const now = useNow();
  const [search, setSearch] = useSearchParams();
  const listView = search.get("view") === "list";
  const scene = query.data?.scene;
  const avatar = useSceneAvatar(scene);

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
    <div className="gem-room-page">
      <div className="content-heading">
        <div>
          <h2>My Space</h2>
          <p className="muted">{scene?.description ?? "Your living room."}</p>
        </div>
        <div className="gem-room-views" role="group" aria-label="View">
          <button type="button" className="secondary-button" aria-pressed={!listView} onClick={() => showList(false)}>
            Room
          </button>
          <button type="button" className="secondary-button" aria-pressed={listView} onClick={() => showList(true)}>
            List
          </button>
        </div>
      </div>
      <div className="gem-room">
        {query.data ? (
          <div className="gem-room-main">
            <RoomTopBar scene={query.data.scene} now={now} />
            {listView ? <SceneList scene={query.data.scene} /> : <SceneStage {...query.data} avatar={avatar} />}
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
        <TodayPanel now={now} />
      </div>
    </div>
  );
}
