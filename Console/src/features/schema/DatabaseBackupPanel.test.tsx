import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { TamaguiProvider } from "tamagui";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { tamaguiConfig } from "@gemsforge/ui-tamagui";
import { api, APIError } from "@gemsforge/engine/api";

import type { DatabaseBackup } from "@gemsforge/engine/types";
import { DatabaseBackupPanel } from "./DatabaseBackupPanel";

const backup: DatabaseBackup = {
  folderName: "gemlife-backup-dev-20261222T030000Z-1a2b3c4d",
  environment: "dev",
  createdAt: "2026-12-22T03:00:00Z",
  snapshotFileName: "GemLife-backup.sqlite",
  snapshotSizeBytes: 8192,
  snapshotSHA256: "0".repeat(64),
  tableCount: 47,
  rowCount: 1204,
  prunedCount: 1,
  offsiteStatus: "copied",
  warnings: [],
};

function renderPanel() {
  render(
    <TamaguiProvider config={tamaguiConfig} defaultTheme="light">
      <QueryClientProvider client={new QueryClient()}>
        <DatabaseBackupPanel />
      </QueryClientProvider>
    </TamaguiProvider>,
  );
  return screen.getByRole("button", { name: "Back up now" });
}

describe("DatabaseBackupPanel", () => {
  beforeEach(() => vi.restoreAllMocks());

  it("runs one backup and reports the folder and counts", async () => {
    let finish: (value: DatabaseBackup) => void = () => undefined;
    const create = vi
      .spyOn(api, "createDatabaseBackup")
      .mockImplementation(() => new Promise((resolve) => (finish = resolve)));
    fireEvent.click(renderPanel());
    const busy = await screen.findByRole("button", { name: "Backing up…" });
    fireEvent.click(busy);
    expect(create).toHaveBeenCalledTimes(1);
    finish(backup);
    expect(await screen.findByText(backup.folderName)).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("47 tables and 1,204 rows from the dev database");
    expect(screen.getByRole("status")).toHaveTextContent("off-Mac folder");
    expect(screen.getByRole("status")).toHaveTextContent("1 older backup removed.");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says when there is no off-Mac copy, and when one failed", async () => {
    vi.spyOn(api, "createDatabaseBackup")
      .mockResolvedValueOnce({ ...backup, offsiteStatus: "not-configured" })
      .mockResolvedValueOnce({ ...backup, offsiteStatus: "failed", warnings: ["The off-Mac copy failed."] });
    const button = renderPanel();
    fireEvent.click(button);
    expect(await screen.findByText(/only on this Mac/)).toBeInTheDocument();
    fireEvent.click(button);
    expect(await screen.findByRole("alert")).toHaveTextContent("The off-Mac copy failed.");
    expect(screen.queryByText(/only on this Mac/)).toBeNull();
  });

  it("shows the reason when the backup fails and can be tried again", async () => {
    vi.spyOn(api, "createDatabaseBackup").mockRejectedValue(new APIError("A backup is already running.", 409));
    const button = renderPanel();
    fireEvent.click(button);
    expect(await screen.findByRole("alert")).toHaveTextContent("A backup is already running.");
    await waitFor(() => expect(button).toBeEnabled());
  });
});
