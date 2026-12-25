/** A page that an `@` mention can point at. */
export interface MentionChoice {
  id: string;
  label: string;
  /** What tells two pages with one name apart, such as where each is. */
  detail?: string;
}

/**
 * The app's pages, for `@` mentions. The editor writes, copies and saves a mention; the app says what
 * the pages are called and opens them. Pass a stable object: a new one opens the page again.
 */
export interface PageMentions {
  /** Pages to offer for the words typed after `@`, best first. */
  search: (query: string) => readonly MentionChoice[];
  /** The page's name now, null when it's gone, or undefined while that isn't known. */
  title: (pageID: string) => string | null | undefined;
  href: (pageID: string) => string;
  open: (pageID: string) => void;
  /** Calls back when a page's name may have changed. Returns how to stop. */
  subscribe: (listener: () => void) => () => void;
}
