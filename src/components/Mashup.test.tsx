import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Mashup } from "./Mashup";

describe("Mashup editor", () => {
  it("shows the timeline, per-clip speed sliders and the quality distorter", () => {
    render(<Mashup />);
    expect(screen.getByText("Timeline")).toBeTruthy();
    expect(screen.getByText("Video speed")).toBeTruthy();
    expect(screen.getByText("Song speed")).toBeTruthy();
    expect(screen.getByText("Video quality distorter")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Export mashup MP4" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("labels how wrecked the video is as the distorter moves", () => {
    render(<Mashup />);
    expect(screen.getByText("clean")).toBeTruthy();
    const slider = screen.getByText("Make the video worse on purpose").closest("label")?.querySelector("input[type=range]");
    expect(slider).toBeTruthy();
    fireEvent.change(slider!, { target: { value: "100" } });
    expect(screen.getByText("destroyed")).toBeTruthy();
    fireEvent.change(slider!, { target: { value: "50" } });
    expect(screen.getByText("cursed")).toBeTruthy();
  });
});
