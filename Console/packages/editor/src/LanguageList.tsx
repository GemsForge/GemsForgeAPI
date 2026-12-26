import { useEffect, useRef, useState } from "react";
import { codeLanguages, findLanguage, plainText, searchLanguages } from "./languages";
import { menuPlace } from "./menuPlace";
import type { LanguageMenu, PageSession } from "./session";

/** The code languages, with a field to search them. The field keeps the focus while the arrow keys choose. */
export function LanguageList({ id, menu, session }: { id: string; menu: LanguageMenu; session: PageSession }) {
  const current = findLanguage(menu.language)?.id ?? menu.language;
  const [query, setQuery] = useState("");
  const words = query.trim().toLowerCase();
  const items = [
    ...(plainText.toLowerCase().includes(words) ? [{ id: "", label: plainText }] : []),
    ...(words ? searchLanguages(words) : codeLanguages),
  ];
  const [active, setActive] = useState(() =>
    Math.max(
      0,
      items.findIndex((item) => item.id === current),
    ),
  );
  const box = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);

  useEffect(() => {
    field.current?.focus({ preventScroll: true });
    // The list is placed in the window, so it would stay behind when the page moves.
    const leave = (event: Event) => {
      if (!(event.target instanceof Node && box.current?.contains(event.target))) session.dismissLanguages();
    };
    const events = ["pointerdown", "scroll", "wheel"] as const;
    for (const name of events) window.addEventListener(name, leave, true);
    window.addEventListener("resize", leave);
    return () => {
      for (const name of events) window.removeEventListener(name, leave, true);
      window.removeEventListener("resize", leave);
    };
  }, [session]);

  useEffect(() => {
    document.getElementById(`${id}-language-${active}`)?.scrollIntoView?.({ block: "nearest" });
  }, [active, id, query]);

  return (
    <div className="block-editor-menu block-editor-languages is-typed" ref={box} style={menuPlace(menu)}>
      <input
        ref={field}
        type="text"
        role="combobox"
        aria-label="Search languages"
        aria-expanded="true"
        aria-autocomplete="list"
        aria-controls={`${id}-languages`}
        aria-activedescendant={items.length > 0 ? `${id}-language-${active}` : undefined}
        placeholder="Search languages"
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        value={query}
        onChange={(event) => {
          setQuery(event.currentTarget.value);
          setActive(0);
        }}
        onKeyDown={(event) => {
          const { key } = event;
          if (key === "ArrowDown" || key === "ArrowUp") {
            if (items.length > 0) setActive((active + (key === "ArrowDown" ? 1 : -1) + items.length) % items.length);
          } else if (key === "Enter") {
            if (items[active]) session.closeLanguages(items[active].id);
          } else if (key === "Escape" || key === "Tab") session.closeLanguages();
          else return;
          event.preventDefault();
          event.stopPropagation();
        }}
      />
      <div id={`${id}-languages`} role="listbox" aria-label="Languages">
        {items.map((item, index) => (
          // Keys go to the search field.
          // eslint-disable-next-line jsx-a11y/click-events-have-key-events
          <div
            key={item.id}
            id={`${id}-language-${index}`}
            role="option"
            tabIndex={-1}
            aria-selected={index === active}
            onMouseDown={(event) => event.preventDefault()}
            onMouseMove={() => setActive(index)}
            onClick={() => session.closeLanguages(item.id)}
          >
            <span>{item.label}</span>
            {item.id === current ? <span aria-hidden="true">✓</span> : null}
          </div>
        ))}
      </div>
      {items.length === 0 ? <p role="status">No language with that name.</p> : null}
    </div>
  );
}
