import {
  BookOpenText,
  BriefcaseBusiness,
  DoorOpen,
  Gem,
  GlassWater,
  GraduationCap,
  Laptop,
  Palette,
  ReceiptText,
  ScanFace,
  type LucideIcon,
} from "lucide-react";

/** A small picture beside an object's name. Decoration only: the name always carries the meaning. */
const icons: Readonly<Record<string, LucideIcon>> = {
  laptop: Laptop,
  bookshelf: BookOpenText,
  diploma: GraduationCap,
  "work-bag": BriefcaseBusiness,
  "front-door": DoorOpen,
  receipts: ReceiptText,
  "paint-swatches": Palette,
  mirror: ScanFace,
  "water-bottle": GlassWater,
};

export const sceneIcon = (objectID: string): LucideIcon => icons[objectID] ?? Gem;
