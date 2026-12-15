/*
 * GemsForge dashboard kit helpers (gemsforge-visuals skill, platform #105).
 * Paste into a <script> after kit.css. Defines window.GF. Every helper returns an HTML string and escapes the text it is given,
 * so values read from GitHub, Notion or files can be passed straight in.
 */
(function () {
  /** Line icons, 24x24, stroke only. Add new ones here so every dashboard shares them. */
  const ICONS = {
    refresh: '<path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/>',
    copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/>',
    unlink: '<path d="M9 17H7a5 5 0 0 1 0-10h2M15 7h2a5 5 0 0 1 4 8"/><path d="M3 3l18 18"/>',
    check: '<path d="m5 12 5 5 9-10"/>',
    alert: '<path d="M12 3 2 21h20z"/><path d="M12 10v4M12 18h.01"/>',
    eye: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    file: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M8 13h8M8 17h5"/>',
    folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
    users: '<circle cx="9" cy="8" r="3.5"/><path d="M2 21a7 7 0 0 1 14 0"/><circle cx="17" cy="9" r="2.5"/><path d="M17 14a5 5 0 0 1 5 5"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
    book: '<path d="M4 4h6a3 3 0 0 1 3 3v13a2 2 0 0 0-2-2H4zM20 4h-6a3 3 0 0 0-3 3"/><path d="M20 4v14h-7"/>',
    scale: '<path d="M12 3v18M5 21h14M6 7l-3 7a3 3 0 0 0 6 0zM18 7l-3 7a3 3 0 0 0 6 0zM5 7h14"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    cal: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/>',
    gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1"/>',
    heart: '<path d="M12 21s-7-4.5-9.5-9A5 5 0 0 1 12 6a5 5 0 0 1 9.5 6c-2.5 4.5-9.5 9-9.5 9z"/>',
    send: '<path d="M22 2 11 13M22 2l-7 20-4-9-9-4z"/>',
    plug: '<path d="M9 2v6M15 2v6M6 8h12v4a6 6 0 0 1-12 0zM12 18v4"/>',
    down: '<path d="M12 3v14M5 12l7 7 7-7"/>',
    save: '<path d="M5 3h11l5 5v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"/><path d="M7 3v5h8M7 21v-7h10v7"/>',
    code: '<path d="m8 6-6 6 6 6M16 6l6 6-6 6"/>',
    shield: '<path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6z"/><path d="m9 12 2 2 4-4"/>',
    bot: '<rect x="4" y="8" width="16" height="12" rx="3"/><path d="M12 4v4M9 13h.01M15 13h.01M9 17h6"/>',
    map: '<path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2z"/><path d="M9 4v14M15 6v14"/>',
    flag: '<path d="M5 21V4h11l-2 4 2 4H5"/>',
    chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
    bolt: '<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>',
    tap: '<path d="M9 11V5a2 2 0 1 1 4 0v6M13 10a2 2 0 1 1 4 0v2M17 12a2 2 0 1 1 4 0v3a7 7 0 0 1-7 7h-1a7 7 0 0 1-6-3l-3-5a2 2 0 0 1 3-2l2 2"/>',
    q: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6V14M12 17h.01"/>',
    idea: '<path d="M12 2a7 7 0 0 0-4 12.7V18h8v-3.3A7 7 0 0 0 12 2zM9 22h6"/>',
  };

  /**
   * The status trio. A page keeps the icons and line styles but renames the labels and meanings for its own subject,
   * for example ok = "Always current", watch = "Snapshot copy", broken = "Doesn't reach".
   */
  const STATUS = {
    ok: { label: "On track", icon: "check", meaning: "Working as it should. <b>Nothing to do.</b>" },
    watch: { label: "Needs a look", icon: "eye", meaning: "Works, but <b>can fall behind</b> or needs a check soon." },
    broken: { label: "Broken", icon: "unlink", meaning: "<b>Not working</b> or not reaching where it should. Needs a fix." },
  };

  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const icon = (name) => `<svg class="gf-i" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name] || ICONS.q}</svg>`;
  const st = (s) => (STATUS[s] ? s : "watch");

  /** Formats an hour and minute as "8:39 AM". */
  const clock = (h, m) => `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
  /** Rounds the whole duration before splitting units; invalid input has no scheduled time. */
  const dur = (hours) => {
    if (!Number.isFinite(hours) || hours < 0) return "Not scheduled";
    const minutes = Math.round(hours * 60);
    if (minutes < 60) return `${minutes}m`;
    if (minutes < 24 * 60) return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
    const roundedHours = Math.round(minutes / 60);
    return `${Math.floor(roundedHours / 24)}d ${roundedHours % 24}h`;
  };
  /** The current weekday (0 = Sunday) and hour (with minutes as a fraction) in Eastern time. */
  function nowET() {
    const p = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "numeric", weekday: "short", hourCycle: "h23" }).formatToParts(new Date());
    const get = (t) => p.find((x) => x.type === t).value;
    return { day: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(get("weekday")), hour: +get("hour") + +get("minute") / 60 };
  }

  /** Status pill: icon, word and colour. */
  const pill = (s, label) => `<span class="gf-pill ${st(s)}">${icon(STATUS[st(s)].icon)}${esc(label || STATUS[st(s)].label)}</span>`;
  /** Time badge with a clock icon. */
  const time = (text) => `<span class="gf-time">${icon("clock")}${esc(text)}</span>`;
  /** Who takes the next step: "you" or "agent". */
  const who = (kind, text) => `<span class="gf-who ${kind === "you" ? "you" : "agent"}">${icon(kind === "you" ? "user" : "bot")}${kind === "you" ? "You" : "An agent"}: ${esc(text)}</span>`;

  window.GF = {
    ICONS, STATUS, esc, icon, clock, dur, nowET,
    /** Header: logo data URI, title, one-line short answer, snapshot text. */
    header: ({ logo, title, answer, stamp }) =>
      `<div class="gf-brand">${logo ? `<img src="${esc(logo)}" alt="GemsForge logo" width="64" height="64">` : ""}<div><h1>${esc(title)}</h1><p>${esc(answer)}</p></div></div>${stamp ? `<span class="gf-stamp">${icon("cal")}${esc(stamp)}</span>` : ""}`,
    /** Number tile for the header band. status is optional: ok, watch or broken colours the number. */
    tile: ({ value, label, icon: ic = "chart", status = "" }) =>
      `<div class="gf-tile ${STATUS[status] ? status : ""}"><span class="gf-ic">${icon(ic)}</span><b>${esc(value)}</b><span>${esc(label)}</span></div>`,
    /** The status key. Meanings may hold <b> for emphasis, so they are trusted text written by the page, never data. */
    key: (which = ["ok", "watch", "broken"]) =>
      `<div class="gf-key">${which.map((s) => `<div class="gf-k ${s}"><h3>${icon(STATUS[s].icon)}${esc(STATUS[s].label)}</h3><p>${STATUS[s].meaning}</p><span class="gf-line"></span></div>`).join("")}</div>`,
    pill, time, who,
    /**
     * Card: a titled box whose border carries the status. Optional parts, in order: status pill (pill: true for the
     * status's own label, or a string), a sentence, fact boxes [{value, label, status?}], a note with a time badge,
     * and who takes the next step {kind, text}. Wrap cards in .gf-cards. Schema: components.json, "Card".
     */
    card: ({ title, icon: ic = "folder", status = "", pill: pl = false, text = "", facts = [], note = "", time: tm = "", who: w = null }) =>
      `<div class="gf-card ${STATUS[status] ? status : ""}"><h3>${icon(ic)}${esc(title)}</h3>${pl && STATUS[status] ? pill(status, typeof pl === "string" ? pl : "") : ""}${text ? `<p>${esc(text)}</p>` : ""}${facts.length ? `<div class="gf-facts">${facts.map((f) => `<div class="${STATUS[f.status] ? f.status : ""}"><b>${esc(f.value)}</b><span>${esc(f.label)}</span></div>`).join("")}</div>` : ""}${note || tm ? `<span class="gf-note">${esc(note)}${note && tm ? " " : ""}${tm ? time(tm) : ""}</span>` : ""}${w ? who(w.kind, w.text) : ""}</div>`,
    /**
     * Steps: a numbered sequence. list: [{title, when, actor, you?, tags?: [{icon, label}]}]. `you: true` marks the
     * owner's step amber. Wrap the result in .gf-steps. Schema: components.json, "Steps".
     */
    steps: (list) =>
      list.map((s, i) => `<div class="gf-step"><span class="gf-top"><span class="gf-num ${s.you ? "you" : ""}">${i + 1}</span><span><h3>${esc(s.title)}</h3>${s.when ? time(s.when) : ""}</span></span><span class="gf-tags">${(s.tags || []).map((t) => `<span>${icon(t.icon)}${esc(t.label)}</span>`).join("")}${s.actor ? `<span class="gf-actor">${esc(s.actor)}</span>` : ""}</span></div>`).join(""),
    /** Footer: logo data URI (optional) and one line naming the sources and snapshot. Returns the whole <footer>. */
    footer: ({ logo = "", text }) =>
      `<footer class="gf-footer"><div class="gf-wrap">${logo ? `<img src="${esc(logo)}" alt="">` : ""}<span>${esc(text)}</span></div></footer>`,
    /** Countdown chip: unavailable times are labeled rather than shown as a healthy countdown. */
    next: ({ name, icon: ic = "clock", hours, status = "ok" }) => {
      const scheduled = Number.isFinite(hours) && hours >= 0;
      return `<span class="gf-next ${st(!scheduled && status === "ok" ? "watch" : status)}"><span class="gf-av">${icon(ic)}</span>${esc(name)}${scheduled ? " in" : " ·"} <b>${dur(hours)}</b></span>`;
    },
    /** Big number on light ground. */
    big: ({ value, label, note = "", status = "" }) =>
      `<div class="gf-bn ${STATUS[status] ? status : ""}"><b>${esc(value)}</b><span>${esc(label)}</span>${note ? `<small>${esc(note)}</small>` : ""}</div>`,
    /** Bar rows on one common scale. rows: [{label, value, status?}] */
    bars: (rows) => {
      const max = Math.max(1, ...rows.map((r) => r.value));
      return rows.map((r) => `<div class="gf-row ${STATUS[r.status] ? r.status : ""}"><span>${esc(r.label)}</span><span class="gf-t"><i style="width:${(r.value / max) * 100}%"></i></span><b>${esc(r.value)}</b></div>`).join("");
    },
    /**
     * Section nav: one plain anchor per section, in page order. Pass the same [id, label] pairs the page uses for its
     * section ids, and place the result right after the header band, before <main>. Ids are letters, digits and hyphens;
     * a pair with any other id is left out, so a link never points at nothing safe to write.
     */
    nav: (items) =>
      `<nav class="gf-nav" aria-label="Sections"><div class="gf-wrap">${items.filter(([id]) => /^[A-Za-z0-9-]+$/.test(String(id))).map(([id, label]) => `<a href="#${id}">${esc(label)}</a>`).join("")}</div></nav>`,
    /** Section heading with an icon badge. */
    heading: ({ icon: ic, title, sub = "", status = "" }) =>
      `<div class="gf-sh"><span class="gf-badge ${status === "broken" ? "broken" : ""}">${icon(ic)}</span><h2>${esc(title)}</h2></div>${sub ? `<p class="gf-sub">${esc(sub)}</p>` : ""}`,
    /**
     * Day timeline. lanes: [{name, icon, status, note, times: [[h, m], ...], days?: [0-6]}]. Renders the axis, lanes and "now" marker.
     * Returns { html, next } where next lists scheduled lanes by hours until their next run, soonest first.
     */
    day: (lanes) => {
      const n = nowET();
      const axis = [0, 3, 6, 9, 12, 15, 18, 21, 24].map((h) => `<span style="left:${(h / 24) * 100}%">${h % 24 === 0 ? "12a" : h === 12 ? "12p" : h < 12 ? `${h}a` : `${h - 12}p`}</span>`).join("");
      const rows = lanes.map((l) => `<div class="gf-lane"><div class="gf-nm"><span class="gf-av">${icon(l.icon || "clock")}</span><span><b>${esc(l.name)}</b><small class="${st(l.status)}">${esc(l.note || "")}</small><span class="gf-times">${l.times.map(([h, m]) => `<span class="gf-time">${icon("clock")}${clock(h, m)}</span>`).join("")}</span></span></div><div class="gf-track">${l.times.map(([h, m]) => `<span class="gf-dot ${st(l.status)}" style="left:${((h + m / 60) / 24) * 100}%">${clock(h, m).replace(":00", "").replace(" ", "")}</span>`).join("")}</div></div>`).join("");
      const next = lanes.map((l) => {
        let best = Infinity;
        for (let o = 0; o < 8; o++) {
          const d = (n.day + o) % 7;
          if (l.days && !l.days.includes(d)) continue;
          for (const [h, m] of l.times) { const t = o * 24 + h + m / 60 - n.hour; if (t > 0 && t < best) best = t; }
        }
        return { name: l.name, icon: l.icon, status: l.status, hours: best };
      }).filter(({ hours }) => Number.isFinite(hours)).sort((a, b) => a.hours - b.hours);
      const html = `<div class="gf-day"><div class="gf-axis">${axis}<div class="gf-now" data-gf-now style="left:${(n.hour / 24) * 100}%"><b>now ${clock(Math.floor(n.hour), Math.floor((n.hour % 1) * 60))}</b></div></div><div class="gf-lanes">${rows}</div></div>`;
      return { html, next };
    },
    /** Call after inserting day().html so the "now" line spans every lane. */
    sizeNow: (root = document) => root.querySelectorAll("[data-gf-now]").forEach((el) => { el.style.height = `${el.closest(".gf-day").querySelector(".gf-lanes").offsetHeight + 40}px`; }),
  };
})();
