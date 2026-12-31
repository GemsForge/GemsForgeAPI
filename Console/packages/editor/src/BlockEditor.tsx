import {
  Fragment,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import type { EditorAdapter } from "./adapter";
import type { AppBlocks } from "./appBlocks";
import type { CanvasCamera } from "./canvasPlace";
import { CanvasTools } from "./CanvasTools";
import { CanvasView } from "./CanvasView";
import { isCode } from "./codeBlock";
import { canColour, colourBlock } from "./colours";
import {
  addAppBlock,
  addBlockBelow,
  blockChoices,
  currentBlock,
  deleteBlock,
  moveBlock,
  nestBlock,
  setListMarker,
  turnInto,
  unnestBlock,
  type BlockCommand,
} from "./commands";
import { gridColumns, maxGridHeight, minGridWidth } from "./gridSize";
import {
  addColumn,
  addColumns,
  canResizeOnGrid,
  columnRange,
  currentColumn,
  currentGridBlock,
  gridSizeOf,
  removeColumn,
  resizeColumn,
  resizeOnGrid,
  selectColumns,
} from "./layout";
import { LanguageList } from "./LanguageList";
import type { PageMentions } from "./mentions";
import { menuPlace } from "./menuPlace";
import { colourNames, readColour, safeLink, type ColourKind, type EditorBlock } from "./model";
import { outOfGrid, ResizeHandles, SizeStepper } from "./ResizeHandles";
import type { SaveStatus } from "./saver";
import { PageSession, type ResizeHandle, type SessionState, type TypedMenu } from "./session";
import {
  addRow,
  addSimpleTable,
  addTableColumn,
  currentTable,
  moveRows,
  moveTableColumns,
  removeRows,
  removeTableColumns,
  toggleHeader,
} from "./simpleTable";

interface MenuItem {
  key: string;
  label: string;
  hint?: string;
  run: () => void;
  disabled?: boolean;
  /** Set on a choice between several, where one is the current one. */
  isChecked?: boolean;
  /** Set on a setting that is on or off by itself. */
  isOn?: boolean;
  /** Shows what a colour looks like, beside its name. */
  sample?: ReactNode;
}

const formats = [
  { mark: "bold", label: "Bold", sign: "B", keys: "⌘B" },
  { mark: "italic", label: "Italic", sign: "I", keys: "⌘I" },
  { mark: "underline", label: "Underline", sign: "U", keys: "⌘U" },
  { mark: "strike", label: "Strikethrough", sign: "S", keys: "⌘⇧S" },
  { mark: "code", label: "Inline code", sign: "<>", keys: "⌘E" },
] as const;

const colourLabels: Record<ColourKind, { label: string; none: string }> = {
  textColor: { label: "Text colour", none: "Default" },
  highlight: { label: "Highlight", none: "None" },
};
const capital = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

/** The letter that shows a colour, on words or behind them. */
const ColourSample = ({ kind, colour }: { kind: ColourKind; colour?: string }) => (
  <span
    className={`block-editor-sample ${kind === "textColor" ? "is-words" : ""}`}
    aria-hidden="true"
    {...(colour ? { [kind === "textColor" ? "data-text-color" : "data-highlight"]: colour } : {})}
  >
    A
  </span>
);

const statusText: Record<SaveStatus["state"], string> = {
  idle: "",
  unsaved: "Unsaved changes",
  saving: "Saving…",
  saved: "Saved",
  conflict: "Not saved",
  error: "Not saved",
};

export interface BlockEditorProps {
  adapter: EditorAdapter;
  /** Names the writing area for screen readers, such as "Page content". */
  label: string;
  /** Blocks the app draws itself. Keep the object stable, like the adapter. */
  appBlocks?: AppBlocks;
  /** The app's pages, for `@` mentions. Keep it stable too. Without it a saved mention is plain words. */
  mentions?: PageMentions;
  /**
   * `grid` lays the page's blocks on 12, 6 or 1 columns, as its width allows. `canvas` puts them anywhere,
   * with arrows between them.
   */
  layout?: "document" | "grid" | "canvas";
  /** Something the app can do with an Image or File block's file, offered under "Block actions". */
  fileAction?: { label: string; run: (file: { fileID: string; name: string }) => void };
  /** Shows the page without the tools that change it. Links, toggles, to-dos and the app's own blocks still work. */
  isReadOnly?: boolean;
}

interface LoadedBlocks {
  adapter: EditorAdapter;
  isReadOnly: boolean;
  isCanvas: boolean;
  blocks: EditorBlock[] | null;
}

/** What to keep while a page that changed elsewhere loads again. */
interface ReadingPlace {
  height: number;
  /** Where the cursor was, when the owner was in the page. */
  caret?: number;
  camera?: CanvasCamera;
}

/** A page of blocks. Pass a stable `adapter`; a new one opens its page. */
export function BlockEditor({ adapter, isReadOnly = false, ...page }: BlockEditorProps) {
  // A canvas is another way of editing the page, so changing to or from it opens the saved page again.
  const isCanvas = page.layout === "canvas";
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<LoadedBlocks | null>(null);
  const [place, setPlace] = useState<ReadingPlace>();
  const loadAgain = useCallback((from?: ReadingPlace) => {
    setPlace(from);
    setLoaded(null);
    setAttempt((count) => count + 1);
  }, []);
  useEffect(() => {
    let cancelled = false;
    adapter.load().then(
      (blocks) => !cancelled && setLoaded({ adapter, isReadOnly, isCanvas, blocks }),
      () => !cancelled && setLoaded({ adapter, isReadOnly, isCanvas, blocks: null }),
    );
    return () => {
      cancelled = true;
      // Coming back to this page must load it again: these blocks are old by then.
      setLoaded(null);
    };
  }, [adapter, attempt, isCanvas, isReadOnly]);

  // A page loaded for an earlier adapter, or before its last edits, is never shown under this one.
  const current =
    loaded?.adapter === adapter && loaded.isReadOnly === isReadOnly && loaded.isCanvas === isCanvas ? loaded : null;
  if (!current)
    // While a page loads again it keeps its height, so the screen doesn't jump.
    return (
      <p role="status" style={{ minHeight: place?.height }}>
        Loading page…
      </p>
    );
  if (!current.blocks)
    return (
      <div className="block-editor" role="alert">
        <p>This page's text could not be loaded.</p>
        <button type="button" onClick={() => loadAgain()}>
          Try again
        </button>
      </div>
    );
  return (
    <LoadedPage
      {...page}
      adapter={adapter}
      isReadOnly={isReadOnly}
      blocks={current.blocks}
      caret={place?.caret}
      camera={place?.camera}
      onOld={loadAgain}
    />
  );
}

const noBlocks: never[] = [];
const noChanges = () => () => undefined;

/** Draws the app's blocks in the elements the editor made for them. */
function AppBlockViews({ app, session }: { app: AppBlocks; session: PageSession | null }) {
  const host = session?.appBlocks;
  const shown = useSyncExternalStore(host?.subscribe ?? noChanges, host?.current ?? (() => noBlocks));
  return shown.map(({ key, element, block, change }) => (
    <Fragment key={key}>{createPortal(app.render(block, change), element)}</Fragment>
  ));
}

function LoadedPage({
  adapter,
  label,
  blocks,
  appBlocks,
  mentions,
  layout = "document",
  fileAction,
  isReadOnly,
  caret,
  camera,
  onOld,
}: BlockEditorProps & {
  blocks: EditorBlock[];
  caret?: number;
  camera?: CanvasCamera;
  onOld: (place: ReadingPlace) => void;
}) {
  const isCanvas = layout === "canvas";
  const root = useRef<HTMLDivElement>(null);
  const mount = useRef<HTMLDivElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const [session, setSession] = useState<PageSession | null>(null);
  const [state, setState] = useState<SessionState>({
    status: { state: "idle" },
    menu: null,
    languages: null,
    notice: null,
    drop: null,
  });
  const [picking, setPicking] = useState<"Image" | "File">("Image");
  const [choosing, setChoosing] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [tableOpen, setTableOpen] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  /** The open list of colours, for the chosen words or for the whole block. */
  const [colouring, setColouring] = useState<{ kind: ColourKind; isWhole: boolean } | null>(null);
  const [grip, setGrip] = useState<{ id: string; left: number; top: number } | null>(null);
  const [handles, setHandles] = useState<ResizeHandle[]>([]);
  const resizing = useRef(false);
  const id = useId();

  // The handles are placed in the window, so they would stay behind when the page scrolls.
  useEffect(() => {
    if (handles.length === 0) return;
    const hide = () => {
      if (!resizing.current) setHandles([]);
    };
    window.addEventListener("scroll", hide, true);
    return () => window.removeEventListener("scroll", hide, true);
  }, [handles]);

  useEffect(() => {
    const opened = new PageSession(
      mount.current!,
      adapter,
      blocks,
      isReadOnly
        ? { role: "group", "aria-label": label }
        : { role: "textbox", "aria-multiline": "true", "aria-label": label, "aria-describedby": `${id}-help` },
      setState,
      appBlocks,
      mentions,
      isCanvas,
    );
    opened.editor.setEditable(!isReadOnly, false);
    if (caret !== undefined && !isReadOnly) opened.editor.commands.focus(caret, { scrollIntoView: false });
    setSession(opened);
    setState(opened.state);
    const beforeLeaving = (event: BeforeUnloadEvent) => {
      if (!opened.hasUnsavedChanges) return;
      void opened.save();
      event.preventDefault();
    };
    window.addEventListener("beforeunload", beforeLeaving);
    return () => {
      window.removeEventListener("beforeunload", beforeLeaving);
      opened.close();
    };
  }, [adapter, appBlocks, blocks, caret, id, isCanvas, isReadOnly, label, mentions]);

  // Words typed in one of the app's blocks, such as a form, are only in that block: loading again would lose them.
  const isFormUsed = useRef(false);
  useEffect(
    () =>
      adapter.onChangedElsewhere?.(() => {
        if (!session || session.hasUnsavedChanges || isFormUsed.current || document.querySelector('[role="dialog"]'))
          return;
        const { editor } = session;
        onOld({
          height: root.current?.offsetHeight ?? 0,
          caret: editor.view.hasFocus() ? editor.state.selection.from : undefined,
          camera: session.canvas?.camera(),
        });
      }),
    [adapter, onOld, session],
  );

  const editor = session?.editor;
  // A change can move the block the handles belong to, by keyboard or undo as well.
  useEffect(() => {
    if (!editor) return;
    const hide = () => {
      if (resizing.current) return;
      setGrip(null);
      setHandles([]);
    };
    editor.on("update", hide);
    return () => {
      editor.off("update", hide);
    };
  }, [editor]);
  const block = editor ? currentBlock(editor.state) : null;
  const marker = block?.node.type.name === "bulletedList" ? (block.node.attrs.marker as string) : null;
  const column = editor ? currentColumn(editor.state) : null;
  const action = (name: string, command: BlockCommand, hint?: string) => ({
    key: name,
    label: name,
    hint,
    disabled: !session?.can(command),
    run: () => session?.run(command),
  });
  const inCode = block !== null && isCode(block.node);
  const fileID = block && ["image", "file"].includes(block.node.type.name) ? block.node.attrs.fileId : null;
  const colourItems = (kind: ColourKind): MenuItem[] => {
    if (!editor || colouring?.kind !== kind) return [];
    const { isWhole } = colouring;
    const now = readColour(isWhole ? block?.node.attrs[kind] : editor.getAttributes(kind).color);
    const choose = (colour: string | null) => () => {
      if (isWhole) return session?.run(colourBlock(kind, colour));
      const chain = editor.chain().focus();
      (colour ? chain.setMark(kind, { color: colour }) : chain.unsetMark(kind)).run();
    };
    return [
      {
        key: "none",
        label: colourLabels[kind].none,
        isChecked: now === null,
        sample: <ColourSample kind={kind} />,
        run: choose(null),
      },
      ...colourNames.map((colour) => ({
        key: colour,
        label: capital(colour),
        isChecked: now === colour,
        sample: <ColourSample kind={kind} colour={colour} />,
        run: choose(colour),
      })),
    ];
  };
  const blockActions = menuOpen
    ? [
        ...(marker
          ? [
              action(
                marker === "dash" ? "Use bullets for this list" : "Use dashes for this list",
                setListMarker(marker === "dash" ? "bullet" : "dash"),
              ),
            ]
          : []),
        action("Move up", moveBlock(-1), "⌥⇧↑"),
        action("Move down", moveBlock(1), "⌥⇧↓"),
        action("Nest", nestBlock, "Tab"),
        action("Un-nest", unnestBlock, "⇧Tab"),
        action("Delete", deleteBlock),
        ...(fileAction && fileID
          ? [
              {
                key: "file",
                label: fileAction.label,
                run: () => fileAction.run({ fileID: String(fileID), name: String(block!.node.attrs.name ?? "File") }),
              },
            ]
          : []),
        ...(inCode ? [{ key: "language", label: "Language of the code…", run: () => session?.pickLanguage() }] : []),
        ...(["textColor", "highlight"] as const).map((kind) => ({
          key: kind,
          label: kind === "textColor" ? "Colour the whole block…" : "Highlight the whole block…",
          disabled: !block || !canColour(block.node, kind),
          run: () => setColouring({ kind, isWhole: true }),
        })),
        ...(column
          ? [
              action("Add a column", addColumn),
              action("Remove this column, keep its blocks", removeColumn),
              action("Select all the columns", selectColumns),
            ]
          : []),
        ...blockChoices.map(({ label: name, hint, choice }) => action(`Turn into ${name}`, turnInto(choice), hint)),
      ]
    : [];

  const table = editor && !isReadOnly ? currentTable(editor.state) : null;
  const tableActions: MenuItem[] =
    table && tableOpen
      ? [
          action("Add a row above", addRow("above")),
          action("Add a row below", addRow("below")),
          action("Move the row up", moveRows(-1)),
          action("Move the row down", moveRows(1)),
          action("Remove the row", removeRows),
          action("Add a column on the left", addTableColumn("left")),
          action("Add a column on the right", addTableColumn("right")),
          action("Move the column left", moveTableColumns(-1)),
          action("Move the column right", moveTableColumns(1)),
          action("Remove the column", removeTableColumns),
          { ...action("Header row", toggleHeader("headerRow")), isOn: table.attrs.headerRow === true },
          { ...action("Header column", toggleHeader("headerColumn")), isOn: table.attrs.headerColumn === true },
        ]
      : [];

  const chooseVersion = async (version: "saved" | "mine") => {
    setChoosing(true);
    await session?.chooseVersion(version);
    setChoosing(false);
  };

  const showGrip = (event: { clientX: number; clientY: number; target: EventTarget }) => {
    if (isReadOnly || isCanvas) return;
    const writing = mount.current?.firstElementChild;
    const box = root.current?.getBoundingClientRect();
    const target = event.target as Element;
    if (!writing || !box || resizing.current || target.closest(".block-editor-grip, .block-editor-resize")) return;
    // On the way from a block to the handle beside it, the pointer crosses the space between two blocks.
    const { clientX: x, clientY: y } = event;
    const shown = grip && writing.querySelector(`[data-id="${CSS.escape(grip.id)}"]`)?.getBoundingClientRect();
    if (shown && x < shown.left && x > shown.left - 28 && y >= shown.top && y <= shown.bottom) return;
    const inside = writing.getBoundingClientRect();
    const under =
      target.closest("[data-id]") ??
      document.elementFromPoint(inside.left + inside.width / 2, event.clientY)?.closest("[data-id]");
    if (!under || !writing.contains(under)) return;
    const place = under.getBoundingClientRect();
    setGrip({ id: under.getAttribute("data-id")!, left: place.left - box.left, top: place.top - box.top });
    setHandles(session?.resizeHandles(under) ?? []);
  };
  const hideHandles = () => {
    setGrip(null);
    setHandles([]);
  };

  const { status, menu, languages, notice, drop } = state;
  return (
    <div
      className={`block-editor is-${layout}${isReadOnly ? " is-read-only" : ""}`}
      ref={root}
      onInputCapture={(event) => {
        const field = event.target as Element;
        if (
          field !== editor?.view.dom &&
          !field.closest(
            ".block-editor-link, .block-editor-check, .block-editor-languages, .block-editor-canvas-tools, .block-editor-canvas-list",
          )
        )
          isFormUsed.current = true;
      }}
      onMouseMove={showGrip}
      onMouseLeave={() => {
        if (!resizing.current) hideHandles();
      }}
      onDragOverCapture={(event) => {
        if (!session?.dragOver(event.clientX, event.clientY)) return;
        event.preventDefault();
        event.stopPropagation();
      }}
      onDropCapture={(event) => {
        if (!session?.drop()) return;
        event.preventDefault();
        event.stopPropagation();
        hideHandles();
      }}
    >
      <div className="block-editor-head">
        <div className="block-editor-bar" role="group" aria-label="Page tools" hidden={isReadOnly}>
          <button type="button" disabled={!session} onClick={() => session?.openBlockMenu()}>
            <span aria-hidden="true">+</span> Add block
          </button>
          <MenuButton
            id={`${id}-actions`}
            label="Block actions"
            open={menuOpen}
            onOpen={setMenuOpen}
            disabled={!block}
            items={blockActions}
            onClosed={() => editor?.view.focus()}
          >
            Block actions
          </MenuButton>
          {table ? (
            <MenuButton
              id={`${id}-table`}
              label="Rows and columns"
              className="block-editor-rows"
              open={tableOpen}
              onOpen={setTableOpen}
              disabled={false}
              items={tableActions}
              onClosed={() => editor?.view.focus()}
            >
              Rows and columns
            </MenuButton>
          ) : null}
          <span className="block-editor-formats" role="group" aria-label="Text format">
            {formats.map(({ mark, label: name, sign, keys }) => (
              <button
                key={mark}
                type="button"
                className={`is-${mark}`}
                aria-label={name}
                title={`${name} (${keys})`}
                aria-pressed={editor?.isActive(mark) ?? false}
                disabled={!editor || inCode}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => editor?.chain().focus().toggleMark(mark).run()}
              >
                {sign}
              </button>
            ))}
            <button
              type="button"
              aria-expanded={linkOpen}
              aria-pressed={editor?.isActive("link") ?? false}
              disabled={!editor || inCode || (editor.state.selection.empty && !editor.isActive("link"))}
              onClick={() => setLinkOpen((open) => !open)}
            >
              Link
            </button>
            {(["textColor", "highlight"] as const).map((kind) => {
              const isOpen = colouring?.kind === kind;
              const { label: name } = colourLabels[kind];
              return (
                <MenuButton
                  key={kind}
                  id={`${id}-${kind}`}
                  className="block-editor-colours"
                  label={name}
                  menuLabel={isOpen && colouring.isWhole ? `${name} of the whole block` : name}
                  open={isOpen}
                  onOpen={(open) => setColouring(open ? { kind, isWhole: false } : null)}
                  disabled={!editor || inCode}
                  items={colourItems(kind)}
                  onClosed={() => editor?.view.focus()}
                >
                  <ColourSample kind={kind} colour={readColour(editor?.getAttributes(kind).color) ?? undefined} />
                </MenuButton>
              );
            })}
          </span>
          {session ? <SizeTools session={session} app={appBlocks} isGrid={layout === "grid"} /> : null}
          <span className="block-editor-status" role="status">
            {notice && !notice.problem ? notice.text : statusText[status.state]}
          </span>
        </div>
        {linkOpen && editor ? (
          <LinkForm
            current={String(editor.getAttributes("link").href ?? "")}
            onSave={(href) => {
              const chain = editor.chain().focus().extendMarkRange("link");
              (href ? chain.setLink({ href }) : chain.unsetLink()).run();
              setLinkOpen(false);
            }}
            onCancel={() => {
              setLinkOpen(false);
              editor.view.focus();
            }}
          />
        ) : null}
        {status.state === "conflict" ? (
          <div className="block-editor-notice" role="alert">
            <p>
              This page has a different saved version, so your changes aren't saved yet. Keep mine replaces the saved
              text with what you see here.
            </p>
            <button type="button" disabled={choosing} onClick={() => void chooseVersion("saved")}>
              Use saved
            </button>
            <button type="button" disabled={choosing} onClick={() => void chooseVersion("mine")}>
              Keep mine
            </button>
          </div>
        ) : null}
        {status.state === "error" ? (
          <div className="block-editor-notice" role="alert">
            <p>Your last changes aren't saved: {status.message}</p>
            <button type="button" onClick={() => void session?.save()}>
              Save again
            </button>
          </div>
        ) : null}
        {notice?.problem ? (
          <div className="block-editor-notice" role="alert">
            <p>{notice.text}</p>
            <button type="button" onClick={() => session?.dismissNotice()}>
              Dismiss
            </button>
          </div>
        ) : null}
      </div>
      <p id={`${id}-help`} hidden>
        Type a slash to add a block.
        {mentions
          ? " Type an at sign to mention a page. Move onto a mention with an arrow key, then press Enter to open its page. "
          : " "}
        {isCanvas
          ? "Escape selects the item around the cursor. Then the arrow keys move it, Alt and an arrow key go to the next item, Enter writes in it, Delete removes it and Tab leaves the page. The page tools connect it and change its size."
          : "Tab nests a block; press Escape, then Tab, to leave the page. Alt, Shift and an arrow key move a block, into and out of columns too. "}
        {layout === "grid" ? "The page tools change its width and height." : null}
      </p>
      {isCanvas ? (
        <CanvasView
          session={session}
          app={appBlocks}
          isReadOnly={isReadOnly ?? false}
          camera={camera}
          tools={session && !isReadOnly ? <CanvasTools session={session} app={appBlocks} /> : null}
        >
          <div className="block-editor-mount" data-canvas-back="" ref={mount} />
          {/* In here, a press on one of the app's blocks reaches the canvas too. */}
          {appBlocks ? <AppBlockViews app={appBlocks} session={session} /> : null}
        </CanvasView>
      ) : (
        // A mouse shortcut: Add block does the same by keyboard, touch and screen reader.
        // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
        <div
          className="block-editor-mount"
          ref={mount}
          onClick={(event) => {
            if (event.target === mount.current && !isReadOnly) session?.writeBelow();
          }}
        />
      )}
      {appBlocks && !isCanvas ? <AppBlockViews app={appBlocks} session={session} /> : null}
      {grip && session ? (
        // A mouse shortcut too: Block actions does the same.
        <span
          className="block-editor-grip"
          aria-hidden="true"
          draggable
          title="Drag to move. Click for actions."
          style={{ left: grip.left, top: grip.top }}
          onDragStart={(event) => session.startDrag(grip.id, event.dataTransfer)}
          onDragEnd={() => session.endDrag()}
          onClick={() => {
            session.selectBlock(grip.id);
            setMenuOpen(true);
          }}
        >
          ⠿
        </span>
      ) : null}
      {session ? (
        <ResizeHandles
          handles={handles}
          onGrid={(blockID, size) => session.run(resizeOnGrid(blockID, size, appBlocks))}
          onColumn={(rowID, index, width) => session.run(resizeColumn(rowID, index, width))}
          onBusy={(busy) => {
            resizing.current = busy;
            if (!busy) hideHandles();
          }}
        />
      ) : null}
      {drop ? (
        <div
          className="block-editor-drop"
          style={{ left: drop.left, top: drop.top, width: drop.width, height: drop.height }}
        />
      ) : null}
      {session && menu?.sign === "/" ? (
        <BlockMenu
          key={menu.query}
          id={id}
          menu={menu}
          session={session}
          app={appBlocks}
          canMention={mentions !== undefined}
          onPickFile={(kind) => {
            setPicking(kind);
            if (!picker.current) return;
            picker.current.accept = kind === "Image" ? "image/*" : ".pdf,.txt,.csv,.doc,.docx,.xls,.xlsx,.zip";
            picker.current.click();
          }}
        />
      ) : null}
      {session && languages ? <LanguageList key={languages.id} id={id} menu={languages} session={session} /> : null}
      {session && mentions && menu?.sign === "@" ? (
        <TypedMenuList
          key={menu.query}
          id={id}
          label="Pages"
          menu={menu}
          session={session}
          items={mentions.search(menu.query.trim()).map((choice) => ({
            key: choice.id,
            label: choice.label,
            hint: choice.detail,
            run: () => session.mention(choice),
          }))}
        />
      ) : null}
      <input
        ref={picker}
        type="file"
        hidden
        aria-label="Choose a file"
        onChange={(event) => {
          const files = Array.from(event.currentTarget.files ?? []);
          event.currentTarget.value = "";
          void session?.upload(files, picking);
        }}
      />
    </div>
  );
}

/** The size of the block being written in, for a grid page and for a column. */
function SizeTools({ session, app, isGrid }: { session: PageSession; app?: AppBlocks; isGrid: boolean }) {
  const { state } = session.editor;
  const block = isGrid ? currentGridBlock(state) : null;
  const column = currentColumn(state);
  const canResize = block !== null && canResizeOnGrid(block.node);
  if (!canResize && !column) return null;
  const size = canResize ? gridSizeOf(block.node, app) : null;
  const resize = (change: { width?: number; height?: number }) => () =>
    session.apply(resizeOnGrid(String(block!.node.attrs.id), { ...size!, ...change }, app));
  const range = column && columnRange(column.row, column.index);
  const resizeTo = (width: number) => () =>
    session.apply(resizeColumn(String(column!.row.attrs.id), column!.index, width));
  return (
    <span className="block-editor-sizes">
      {size ? (
        <>
          <SizeStepper
            label="Width"
            value={outOfGrid(size.width)}
            less={{ label: "Narrower", run: size.width > minGridWidth ? resize({ width: size.width - 1 }) : null }}
            more={{ label: "Wider", run: size.width < gridColumns ? resize({ width: size.width + 1 }) : null }}
          />
          <SizeStepper
            label="Height"
            value={size.height === undefined ? "fits" : String(size.height)}
            less={{
              label: "Shorter",
              run: size.height === undefined ? null : resize({ height: size.height > 1 ? size.height - 1 : undefined }),
            }}
            more={{
              label: "Taller",
              run: (size.height ?? 0) < maxGridHeight ? resize({ height: (size.height ?? 0) + 1 }) : null,
            }}
          />
        </>
      ) : null}
      {range ? (
        <SizeStepper
          label="Column"
          value={outOfGrid(range.width)}
          less={{ label: "Narrower column", run: range.width > range.min ? resizeTo(range.width - 1) : null }}
          more={{ label: "Wider column", run: range.width < range.max ? resizeTo(range.width + 1) : null }}
        />
      ) : null}
    </span>
  );
}

function BlockMenu({
  app,
  canMention,
  onPickFile,
  ...place
}: {
  id: string;
  menu: TypedMenu;
  session: PageSession;
  app?: AppBlocks;
  canMention: boolean;
  onPickFile: (kind: "Image" | "File") => void;
}) {
  const { menu, session } = place;
  const query = menu.query.toLowerCase();
  const items = [
    ...blockChoices.map(({ label, hint, words, choice }) => ({
      label,
      hint,
      words,
      run: () => {
        session.clearMenu();
        // On a line with words the new block goes below; an empty line becomes it.
        session.run(addBlockBelow);
        session.run(turnInto(choice));
      },
    })),
    ...(["Image", "File"] as const).map((kind) => ({
      label: kind,
      hint: undefined,
      words: kind === "Image" ? "picture photo upload" : "document pdf attachment upload",
      run: () => {
        session.clearMenu();
        onPickFile(kind);
      },
    })),
    {
      label: "Simple table",
      hint: undefined,
      words: "grid cells rows columns spreadsheet",
      run: () => {
        session.clearMenu();
        session.run(addSimpleTable);
      },
    },
    ...[2, 3].map((count) => ({
      label: `${count} columns`,
      hint: undefined,
      words: "side by side layout",
      run: () => {
        session.clearMenu();
        session.run(addColumns(count));
      },
    })),
    ...(canMention
      ? [{ label: "Mention a page", hint: "@", words: "link at", run: () => session.openMentionMenu() }]
      : []),
    ...(app?.choices ?? []).map(({ label, words, block }) => ({
      label,
      hint: undefined,
      words,
      run: () => {
        session.clearMenu();
        session.run(addAppBlock(block));
      },
    })),
  ].filter((item) => `${item.label} ${item.words}`.toLowerCase().includes(query));
  return <TypedMenuList {...place} label="Blocks" items={items.map((item) => ({ ...item, key: item.label }))} />;
}

/** The menu under the cursor. The writing area keeps the focus and passes its keys on. */
function TypedMenuList({
  id,
  label,
  menu,
  session,
  items,
}: {
  id: string;
  label: string;
  menu: TypedMenu;
  session: PageSession;
  items: MenuItem[];
}) {
  const [active, setActive] = useState(0);
  const count = items.length;

  useEffect(() => {
    return session.listenForMenuKeys((key) => {
      if (count === 0) return false;
      if (key === "ArrowDown" || key === "ArrowUp") {
        setActive((active + (key === "ArrowDown" ? 1 : -1) + count) % count);
        return true;
      }
      if (key !== "Enter" && key !== "Tab") return false;
      items[active].run();
      return true;
    });
  });

  // The writing area keeps the focus while the menu is open, so it points at the active choice.
  useEffect(() => {
    if (count === 0) return;
    const writing = session.editor.view.dom;
    writing.setAttribute("aria-controls", `${id}-typed`);
    writing.setAttribute("aria-activedescendant", `${id}-typed-${active}`);
    document.getElementById(`${id}-typed-${active}`)?.scrollIntoView?.({ block: "nearest" });
    return () => {
      writing.removeAttribute("aria-controls");
      writing.removeAttribute("aria-activedescendant");
    };
  }, [active, count, id, session]);

  if (count === 0) return null;
  return (
    <div
      id={`${id}-typed`}
      className="block-editor-menu is-typed"
      role="listbox"
      aria-label={label}
      style={menuPlace(menu)}
    >
      {items.map((item, index) => (
        // Keys go to the writing area, which passes them on.
        // eslint-disable-next-line jsx-a11y/click-events-have-key-events
        <div
          key={item.key}
          id={`${id}-typed-${index}`}
          role="option"
          tabIndex={-1}
          aria-selected={index === active}
          onMouseDown={(event) => event.preventDefault()}
          onMouseMove={() => setActive(index)}
          onClick={item.run}
        >
          <span>{item.label}</span>
          {item.hint ? <kbd aria-hidden={menu.sign === "/"}>{item.hint}</kbd> : null}
        </div>
      ))}
    </div>
  );
}

/** A button that opens a list of things to do or to choose from. */
function MenuButton({
  id,
  label,
  menuLabel = label,
  className = "",
  children,
  open,
  onOpen,
  disabled,
  items,
  onClosed,
}: {
  id: string;
  label: string;
  /** What the open list is called, when it isn't the button's own name. */
  menuLabel?: string;
  className?: string;
  children: ReactNode;
  open: boolean;
  onOpen: (open: boolean) => void;
  disabled: boolean;
  items: MenuItem[];
  onClosed: () => void;
}) {
  const wrapper = useRef<HTMLSpanElement>(null);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const first = list.current?.querySelector<HTMLElement>('[role="menuitemradio"][aria-checked="true"]');
    (first ?? list.current?.querySelector<HTMLElement>("button:not(:disabled)"))?.focus();
    const outside = (event: PointerEvent) => {
      if (!wrapper.current?.contains(event.target as Node)) onOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [onOpen, open]);
  const close = () => {
    onOpen(false);
    onClosed();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const buttons = Array.from(list.current?.querySelectorAll<HTMLElement>("button:not(:disabled)") ?? []);
    const at = buttons.indexOf(document.activeElement as HTMLElement);
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: buttons.length - 1 }[event.key];
    if (to !== undefined) {
      event.preventDefault();
      buttons[(to + buttons.length) % buttons.length]?.focus();
    } else if (event.key === "Escape" || event.key === "Tab") {
      event.preventDefault();
      close();
    }
  };
  return (
    <span className={`block-editor-actions ${className}`} ref={wrapper}>
      <button
        type="button"
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        disabled={disabled}
        onClick={() => onOpen(!open)}
      >
        {children}
      </button>
      {open ? (
        <div
          id={id}
          ref={list}
          role="menu"
          tabIndex={-1}
          aria-label={menuLabel}
          className="block-editor-menu"
          onKeyDown={onKeyDown}
        >
          {items.map((item) => (
            <button
              key={item.key}
              type="button"
              role={
                item.isOn !== undefined
                  ? "menuitemcheckbox"
                  : item.isChecked === undefined
                    ? "menuitem"
                    : "menuitemradio"
              }
              aria-checked={item.isOn ?? item.isChecked}
              tabIndex={-1}
              disabled={item.disabled}
              onClick={() => {
                item.run();
                close();
              }}
            >
              <span>
                {item.sample}
                {item.label}
              </span>
              {(item.isOn ?? item.isChecked) ? <span aria-hidden="true">✓</span> : null}
              {item.hint ? <kbd aria-hidden="true">{item.hint}</kbd> : null}
            </button>
          ))}
        </div>
      ) : null}
    </span>
  );
}

function LinkForm({
  current,
  onSave,
  onCancel,
}: {
  current: string;
  onSave: (href: string | null) => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(current);
  const [problem, setProblem] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const id = useId();
  useEffect(() => field.current?.focus(), []);
  return (
    <form
      className="block-editor-link"
      onSubmit={(event) => {
        event.preventDefault();
        const typed = value.trim();
        if (!typed) return onSave(null);
        const href = safeLink(/^[a-z][a-z0-9+.-]*:/i.test(typed) ? typed : `https://${typed}`);
        if (href) onSave(href);
        else setProblem(true);
      }}
    >
      <label htmlFor={`${id}-link`}>Link address</label>
      <input
        id={`${id}-link`}
        ref={field}
        type="text"
        inputMode="url"
        value={value}
        aria-invalid={problem}
        aria-describedby={problem ? `${id}-problem` : undefined}
        onKeyDown={(event) => {
          if (event.key === "Escape") onCancel();
        }}
        onChange={(event) => {
          setValue(event.currentTarget.value);
          setProblem(false);
        }}
      />
      <button type="submit">Save link</button>
      {current ? (
        <button type="button" onClick={() => onSave(null)}>
          Remove link
        </button>
      ) : null}
      <button type="button" onClick={onCancel}>
        Cancel
      </button>
      {problem ? (
        <p id={`${id}-problem`} role="alert">
          Use a web address (https) or an email link (mailto).
        </p>
      ) : null}
    </form>
  );
}
