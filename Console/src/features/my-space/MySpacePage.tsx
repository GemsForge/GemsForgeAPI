import { useSearchParams } from "react-router-dom";
import { useNow } from "../../hooks/useNow";
import { gemLifeAssetUrl } from "../gem-life/assets";
import { RoomTopBar } from "../gem-life/RoomTopBar";
import { useSceneQuery } from "../gem-life/scene";
import { SceneList, SceneStage } from "../gem-life/SceneStage";
import { useAvatarManifestQuery } from "../my-gem/avatarManifest";
import { TodayPanel } from "./TodayPanel";

/**
 * The avatar's still for a scene. A room works without it, so a missing manifest only hides the avatar.
 * A local avatar (#763) may not have the outfit the scene names, so it wears its default outfit then.
 */
function useSceneAvatar(sceneOutfit: string | undefined, shown: boolean) {
  const manifest = useAvatarManifestQuery().data;
  if (!manifest || !shown) return undefined;
  const wearing = (outfitId: string | undefined) => manifest.outfits.find(({ id }) => id === outfitId);
  const outfit = wearing(sceneOutfit) ?? wearing(manifest.default_outfit);
  return outfit && { src: gemLifeAssetUrl(outfit.still.relative_path), alt: `Your Gem, wearing ${outfit.label}` };
}

/** My Space (#630): a room whose objects open the Workspace, with today's records beside it. */
export function MySpacePage() {
  const query = useSceneQuery("my-space");
  const now = useNow();
  const [search, setSearch] = useSearchParams();
  const listView = search.get("view") === "list";
  const scene = query.data?.scene;
  const avatar = useSceneAvatar(scene?.avatar?.outfit, Boolean(scene?.avatar));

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
