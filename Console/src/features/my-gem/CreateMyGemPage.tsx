import { AvatarViewer, type AvatarOutfit } from "./AvatarViewer";

/** Outfits shipped as placeholders until the owner's Blender avatar replaces them (#621). */
export const placeholderOutfits: AvatarOutfit[] = [
  { id: "cardigan", label: "Cardigan" },
  { id: "athletic", label: "Athletic" },
];

export function CreateMyGemPage() {
  return (
    <div className="create-my-gem">
      <div className="content-heading">
        <div>
          <h2>Create My Gem</h2>
          <p className="muted">Turn your avatar and try each outfit.</p>
        </div>
      </div>
      <AvatarViewer label="Your Gem" outfits={placeholderOutfits} />
    </div>
  );
}
