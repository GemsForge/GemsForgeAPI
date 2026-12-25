import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TamaguiProvider } from "tamagui";
import { tamaguiConfig } from "@gemsforge/ui-tamagui";
import { api } from "@gemsforge/engine/api";
import { AccountNumberReveal } from "./AccountNumberReveal";

const reveal = vi.fn();

function renderReveal(onRowClick = vi.fn(), masked: string | null = "••••7890") {
  return render(
    <TamaguiProvider config={tamaguiConfig} defaultTheme="light">
      <div onClick={onRowClick} onKeyDown={onRowClick}>
        <AccountNumberReveal serviceID={7} service="Internet" masked={masked} />
      </div>
    </TamaguiProvider>,
  );
}

describe("AccountNumberReveal", () => {
  beforeEach(() => {
    reveal.mockReset();
    vi.spyOn(api, "revealServiceAccountNumber").mockImplementation(reveal);
  });

  it("shows the full number after Reveal and hides it again on Hide", async () => {
    reveal.mockResolvedValue({ id: 7, accountNumber: "1234567890" });
    renderReveal();
    expect(screen.queryByText("1234567890")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Reveal account number for Internet" }));
    await screen.findByText("1234567890");
    expect(reveal).toHaveBeenCalledWith(7);

    fireEvent.click(screen.getByRole("button", { name: "Hide account number for Internet" }));
    expect(screen.queryByText("1234567890")).toBeNull();
    expect(screen.getByRole("button", { name: "Reveal account number for Internet" })).toBeTruthy();
  });

  it("says so and shows no number when the reveal fails", async () => {
    reveal.mockRejectedValue(new Error("Request failed"));
    renderReveal();
    fireEvent.click(screen.getByRole("button", { name: "Reveal account number for Internet" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Couldn't reveal the account number");
    expect(screen.getByRole("button", { name: "Retry revealing account number for Internet" })).toBeTruthy();
  });

  it("doesn't pass a press through to the row around it", async () => {
    reveal.mockResolvedValue({ id: 7, accountNumber: "1234567890" });
    const onRowClick = vi.fn();
    renderReveal(onRowClick);
    const button = screen.getByRole("button", { name: "Reveal account number for Internet" });
    fireEvent.keyDown(button, { key: "Enter" });
    fireEvent.click(button);
    await waitFor(() => expect(reveal).toHaveBeenCalledTimes(1));
    expect(onRowClick).not.toHaveBeenCalled();
  });

  it("shows no button when there is no number", () => {
    renderReveal(vi.fn(), null);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("drops a late answer once the masked number has changed", async () => {
    let answer: (value: unknown) => void = () => undefined;
    reveal.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const view = renderReveal();
    fireEvent.click(screen.getByRole("button", { name: "Reveal account number for Internet" }));
    view.rerender(
      <TamaguiProvider config={tamaguiConfig} defaultTheme="light">
        <div>
          <AccountNumberReveal serviceID={7} service="Internet" masked="••••1111" />
        </div>
      </TamaguiProvider>,
    );
    answer({ id: 7, accountNumber: "1234567890" });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Reveal account number for Internet" })).not.toBeDisabled(),
    );
    expect(screen.queryByText("1234567890")).toBeNull();
  });
});
