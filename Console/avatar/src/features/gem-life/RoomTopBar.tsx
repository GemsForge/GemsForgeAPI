import { Link } from "react-router-dom";
import { Gem } from "lucide-react";
import type { Dayjs } from "dayjs";
import type { ReactNode } from "react";
import { actionPath, type Scene } from "./scene";

const clockFormat = { time: "h:mm A", date: "dddd, D MMMM", "date-time": "dddd, D MMMM · h:mm A" } as const;

/** The slim bar over a room: our gem badge, the scene's clock and shortcuts, then the room's own buttons. */
export function RoomTopBar({ scene, now, children }: { scene: Scene; now: Dayjs; children?: ReactNode }) {
  return (
    <div className="gem-room-bar">
      <Gem className="gem-room-badge" size={20} aria-hidden="true" />
      {scene.hud.top_bar.map((widget) =>
        widget.type === "clock" ? (
          <time key={widget.id} dateTime={now.format("YYYY-MM-DDTHH:mm")}>
            {now.format(clockFormat[widget.show])}
          </time>
        ) : (
          <Link key={widget.id} to={actionPath(widget.action)}>
            {widget.label}
          </Link>
        ),
      )}
      {children}
    </div>
  );
}
