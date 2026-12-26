import { FileText, Network } from "lucide-react";
import { useDomainsQuery } from "@gemsforge/engine/data/domainQueries";
import { usePagesQuery } from "@gemsforge/engine/data/workflowQueries";
import { SidebarRow } from "./SidebarRow";

type PageLink = { key: string; label: string; to: string; kind: "domain" | "page" };

/** Domains and root ForgeKeeper pages, for the sidebar and ⌘K. */
export function useForgeKeeperLinks() {
  const domains = useDomainsQuery();
  const rootPages = usePagesQuery({ kind: "roots" });
  const links: PageLink[] = [
    ...(domains.data ?? []).map((domain) => ({
      key: `domain-${domain.id}`,
      label: domain.title || domain.id,
      to: `/forgekeeper/domain/${encodeURIComponent(domain.id)}`,
      kind: "domain" as const,
    })),
    ...(rootPages.data ?? []).map((page) => ({
      key: `page-${page.id}`,
      label: page.title || "Untitled page",
      to: `/forgekeeper/${page.id}/children`,
      kind: "page" as const,
    })),
  ];
  return { domains, rootPages, links };
}

/** Lists domains and root ForgeKeeper pages in the sidebar until Spaces hold them. */
export function WireframePageLinks() {
  const { domains, rootPages, links } = useForgeKeeperLinks();
  if (domains.isPending || rootPages.isPending)
    return (
      <p className="sidebar-empty" role="status">
        Loading pages…
      </p>
    );
  if (domains.isError || rootPages.isError)
    return (
      <div className="sidebar-error" role="alert">
        <p className="sidebar-empty">Pages could not be loaded.</p>
        <button
          type="button"
          onClick={() => {
            if (domains.isError) void domains.refetch();
            if (rootPages.isError) void rootPages.refetch();
          }}
        >
          Retry
        </button>
      </div>
    );
  if (links.length === 0) return <p className="sidebar-empty">No pages yet</p>;
  return links.map((link) => (
    <SidebarRow key={link.key} to={link.to} label={link.label} icon={link.kind === "domain" ? Network : FileText} />
  ));
}
