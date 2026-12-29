import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import AppShell from "./AppShell";

afterEach(() => {
  cleanup();
  localStorage.removeItem("gem.sidebarCollapsed");
});

describe("App navigation sidebar", () => {
  it("offers a full-document return to GEM only from system mode with authorized groups", () => {
    const { rerender } = render(<MemoryRouter><AppShell systemOnly returnToGemHref="/secure/?group=myrtle-beach#/trips" /></MemoryRouter>);
    expect(screen.getByRole("link", { name: "Return to GEM" })).toHaveAttribute("href", "/secure/?group=myrtle-beach#/trips");
    expect(screen.queryByRole("link", { name: "Events" })).not.toBeInTheDocument();
    rerender(<MemoryRouter><AppShell systemOnly /></MemoryRouter>);
    expect(screen.queryByRole("link", { name: "Return to GEM" })).not.toBeInTheDocument();
    rerender(<MemoryRouter><AppShell /></MemoryRouter>);
    expect(screen.queryByRole("link", { name: "Return to GEM" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Events" })).toBeInTheDocument();
  });
  it("collapses and restores the saved preference across mounts with accessible navigation", () => {
    const { unmount } = render(<MemoryRouter><AppShell /></MemoryRouter>);
    const collapse = screen.getByRole("button", { name: "Collapse sidebar" });
    expect(collapse).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(collapse);
    expect(localStorage.getItem("gem.sidebarCollapsed")).toBe("true");
    expect(screen.getByRole("link", { name: "Course Master" })).toBeInTheDocument();
    unmount();

    render(<MemoryRouter><AppShell /></MemoryRouter>);
    const expand = screen.getByRole("button", { name: "Expand sidebar" });
    expect(expand).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(expand);
    expect(localStorage.getItem("gem.sidebarCollapsed")).toBe("false");
    expect(screen.getByRole("button", { name: "Collapse sidebar" })).toBeInTheDocument();
  });
});
