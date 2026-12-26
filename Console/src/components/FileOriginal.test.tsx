import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TamaguiProvider } from "tamagui";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, APIError } from "@gemsforge/engine/api";
import { FileOriginal } from "@gemsforge/engine/features/workspace/FileOriginal";
import type { FileSource } from "@gemsforge/engine/types";
import { tamaguiConfig } from "@gemsforge/ui-tamagui";

const none: FileSource = { kind: "none", breadcrumb: [] };
const onMac: FileSource = {
  kind: "mac",
  location: "/Users/sample/Documents/Taxes/W-2.pdf",
  breadcrumb: ["Mac", "Documents", "Taxes", "W-2.pdf"],
  lastSeenAt: "2026-12-20T10:00:00Z",
  checkResult: "found",
};

function open(source: FileSource) {
  vi.spyOn(api, "getFileSource").mockResolvedValue(source);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(
    <QueryClientProvider client={client}>
      <TamaguiProvider config={tamaguiConfig} defaultTheme="light">
        <FileOriginal fileID="file-1" name="W-2.pdf" />
      </TamaguiProvider>
    </QueryClientProvider>,
  );
  return screen.findByRole("region", { name: "Original of W-2.pdf" });
}

const steps = (name: string) =>
  within(screen.getByRole("list", { name }))
    .getAllByRole("listitem")
    .map((item) => item.textContent);

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  delete window.webkit;
});

describe("FileOriginal", () => {
  it("says when the place isn't known and saves the one the owner gives", async () => {
    const save = vi.spyOn(api, "saveFileSource").mockResolvedValue(onMac);
    await open(none);
    expect(screen.getByText("Its place isn't known.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Add its place" }));
    const field = screen.getByLabelText("Full path or web link");
    fireEvent.change(field, { target: { value: onMac.location } });
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect(steps("Where the original is")).toEqual(onMac.breadcrumb));
    expect(save).toHaveBeenCalledWith("file-1", onMac.location);
    expect(screen.queryByLabelText("Full path or web link")).not.toBeInTheDocument();
  });

  it("keeps what was typed when it is refused", async () => {
    vi.spyOn(api, "saveFileSource").mockRejectedValue(new APIError("Enter a full path.", 422));
    await open(none);
    fireEvent.click(screen.getByRole("button", { name: "Add its place" }));
    fireEvent.change(screen.getByLabelText("Full path or web link"), { target: { value: "Documents" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Enter a full path.");
    expect(screen.getByLabelText("Full path or web link")).toHaveValue("Documents");
  });

  it("offers Reveal in Finder only in the Mac app", async () => {
    await open(onMac);
    expect(screen.queryByRole("button", { name: "Reveal in Finder" })).not.toBeInTheDocument();
    cleanup();
    const postMessage = vi.fn();
    window.webkit = { messageHandlers: { gemLife: { postMessage } } };
    const reveal = vi.spyOn(api, "checkFileSource").mockResolvedValue({ ...onMac, checkResult: "missing" });
    await open(onMac);
    fireEvent.click(screen.getByRole("button", { name: "Reveal in Finder" }));
    expect(await screen.findByText(/^Missing/)).toBeInTheDocument();
    expect(reveal).toHaveBeenCalledWith("file-1", "reveal");
    expect(postMessage).not.toHaveBeenCalled();
  });

  it("checks a file and takes its new place when it moved", async () => {
    const moved = {
      ...onMac,
      checkResult: "moved" as const,
      movedTo: "/Users/sample/Archive/W-2.pdf",
      movedToBreadcrumb: ["Mac", "Archive", "W-2.pdf"],
    };
    const check = vi.spyOn(api, "checkFileSource").mockResolvedValue(moved);
    const save = vi.spyOn(api, "saveFileSource").mockResolvedValue(onMac);
    await open(onMac);
    fireEvent.click(screen.getByRole("button", { name: "Still there?" }));
    await waitFor(() => expect(steps("Where it is now")).toEqual(moved.movedToBreadcrumb));
    expect(check).toHaveBeenCalledWith("file-1", "check");
    fireEvent.click(screen.getByRole("button", { name: "Use the new place" }));
    await waitFor(() => expect(save).toHaveBeenCalledWith("file-1", moved.movedTo));
  });

  it("says why it couldn't check and keeps what it knew", async () => {
    vi.spyOn(api, "checkFileSource").mockRejectedValue(new APIError("Couldn't check.", 409));
    await open(onMac);
    fireEvent.click(screen.getByRole("button", { name: "Still there?" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't check.");
    expect(screen.getByText(/^Last seen/)).toBeInTheDocument();
  });

  it("opens a Drive link in a new window and can forget it", async () => {
    const remove = vi.spyOn(api, "removeFileSource").mockResolvedValue(undefined);
    await open({ kind: "drive", location: "https://drive.google.com/file/d/abc", breadcrumb: ["Google Drive"] });
    const link = screen.getByRole("link", { name: "Open in Drive" });
    expect(link).toHaveAttribute("href", "https://drive.google.com/file/d/abc");
    expect(link).toHaveAttribute("target", "_blank");
    expect(screen.queryByRole("button", { name: "Still there?" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Forget" }));
    expect(await screen.findByText("Its place isn't known.")).toBeInTheDocument();
    expect(remove).toHaveBeenCalledWith("file-1");
  });
});
