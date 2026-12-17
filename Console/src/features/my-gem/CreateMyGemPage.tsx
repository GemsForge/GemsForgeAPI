import { AvatarViewer } from "./AvatarViewer";
import { useAvatarManifestQuery } from "./avatarManifest";

export function CreateMyGemPage() {
  const manifest = useAvatarManifestQuery();

  return (
    <div className="create-my-gem">
      <div className="content-heading">
        <div>
          <h2>Create My Gem</h2>
          <p className="muted">Turn your avatar and try each outfit.</p>
        </div>
      </div>
      {manifest.data ? (
        <AvatarViewer label="Your Gem" manifest={manifest.data} />
      ) : manifest.error ? (
        <div role="alert">
          <p>Your avatar's outfits couldn't be loaded.</p>
          <button type="button" className="secondary-button" onClick={() => void manifest.refetch()}>
            Try again
          </button>
        </div>
      ) : (
        <p role="status">Loading your avatar…</p>
      )}
    </div>
  );
}
