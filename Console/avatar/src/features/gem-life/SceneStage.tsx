import { createElement, type CSSProperties } from "react";
import { Link } from "react-router-dom";
import { useMediaQuery } from "@gemsforge/engine/hooks/useMediaQuery";
import { gemLifeAssetUrl } from "./assets";
import { actionPath, type LoadedScene, type SceneCamera, type SceneObject } from "./scene";
import { sceneIcon } from "./sceneIcons";

const percent = (value: number) => `${value * 100}%`;

/** Areas narrower than this share of the picture have no room for a name, so the name shows on hover and focus. */
const NAMED_AREA_WIDTH = 0.07;

/** A name can be wider than its area. At the picture's sides it lines up with the edge, so it isn't cut off. */
const nameClass = (left: number, width: number) =>
  [width < NAMED_AREA_WIDTH && "is-small", left < 0.05 && "is-start", left + width > 0.95 && "is-end"]
    .filter(Boolean)
    .map((name) => ` ${name}`)
    .join("");

function ObjectName({ object }: { object: SceneObject }) {
  const [thing, page] = object.label.split(" · ");
  return (
    <span className="gem-room-object-name">
      {createElement(sceneIcon(object.id), { size: 16, "aria-hidden": true })}
      <span>
        {/* The object stays on one line with its dot, so a wrap falls before the page it opens. */}
        {page ? <span className="gem-room-nowrap">{`${thing} ·`}</span> : thing}
        {page ? ` ${page}` : null}
      </span>
    </span>
  );
}

export interface SceneStageProps extends LoadedScene {
  /** The avatar for this room, already resolved from the avatar manifest. */
  avatar?: {
    /** The outfit's still, stood on the floor of the picture. */
    src: string;
    alt: string;
    /** The outfit drawn for this room, one full-size transparent picture per layout. It replaces the still. */
    roomPictures?: Record<SceneCamera, string>;
  };
}

/**
 * The picture of a room with its objects as real links over it (#630). Objects keep the scene file's
 * order, so Tab follows it; `hotspots` gives each one its place. On phones, and for any object without a
 * hotspot, a row of chips under the picture opens the same places. The chips are then the ones keyboards
 * and screen readers use, so nothing is announced twice.
 */
export function SceneStage({ scene, hotspots, avatar }: SceneStageProps) {
  const camera: SceneCamera = useMediaQuery("(max-width: 640px)") ? "phone" : "desktop";
  const areas = hotspots?.cameras[camera];
  // Hotspots are listed nearest first, and the nearest one wins where two overlap.
  const placed = new Map(areas?.objects.map((area, index) => [area.id, { area, layer: areas.objects.length - index }]));
  const chips = camera === "phone" ? scene.objects : scene.objects.filter((object) => !placed.has(object.id));

  return (
    <div className="gem-room-stage">
      <div className={`gem-room-window is-${camera}`}>
        <div className={`gem-room-picture is-${camera}`}>
          <img className="gem-room-background" src={gemLifeAssetUrl(scene.backgrounds[camera].relative_path)} alt="" />
          {avatar ? (
            <img
              className={avatar.roomPictures ? "gem-room-background gem-room-avatar-layer" : "gem-room-avatar"}
              src={avatar.roomPictures?.[camera] ?? avatar.src}
              alt={avatar.alt}
            />
          ) : null}
          {scene.objects.map((object) => {
            const place = placed.get(object.id);
            if (!place) return null;
            const [left, top, width, height] = place.area.bbox;
            return (
              <Link
                key={object.id}
                to={actionPath(object.action)}
                className={`gem-room-object${nameClass(left, width)}`}
                title={object.hint}
                aria-hidden={camera === "phone" || undefined}
                tabIndex={camera === "phone" ? -1 : undefined}
                style={
                  {
                    left: percent(left),
                    top: percent(top),
                    width: percent(width),
                    height: percent(height),
                    "--room-layer": place.layer,
                  } as CSSProperties
                }
              >
                <ObjectName object={object} />
              </Link>
            );
          })}
        </div>
      </div>
      {chips.length > 0 ? (
        <ul className="gem-room-chips" aria-label={`${scene.title} objects`}>
          {chips.map((object) => (
            <li key={object.id}>
              <Link to={actionPath(object.action)} className="gem-room-chip" title={object.hint}>
                <ObjectName object={object} />
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/** The same objects as a plain list, with what each one opens. Needs no picture. */
export function SceneList({ scene }: Pick<LoadedScene, "scene">) {
  return (
    <ul className="gem-room-list" aria-label={`${scene.title} objects`}>
      {scene.objects.map((object) => (
        <li key={object.id}>
          <Link to={actionPath(object.action)} className="gem-room-list-item">
            <ObjectName object={object} />
            {object.hint ? <span className="gem-room-hint">{object.hint}</span> : null}
          </Link>
        </li>
      ))}
    </ul>
  );
}
