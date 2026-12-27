import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import NumericInput from "./NumericInput";

afterEach(cleanup);

function Example({ decimal = false, allowNegative = true }: { decimal?: boolean; allowNegative?: boolean }) {
  const [value, setValue] = useState("");
  return <NumericInput aria-label="Numeric entry" value={value} decimal={decimal}
    allowNegative={allowNegative} onChange={(event) => setValue(event.target.value)} />;
}

describe("spinner-free numeric inputs", () => {
  it("accepts whole numbers and clearing, without accepting fractions or letters", () => {
    render(<Example />);
    const input = screen.getByRole("textbox", { name: "Numeric entry" });
    expect(input).toHaveAttribute("type", "text");
    expect(input).toHaveAttribute("inputmode", "numeric");
    fireEvent.change(input, { target: { value: "129" } });
    expect(input).toHaveValue("129");
    for (const value of ["129.5", "abc", "1e2"]) {
      fireEvent.change(input, { target: { value } });
      expect(input).toHaveValue("129");
    }
    fireEvent.change(input, { target: { value: "" } });
    expect(input).toHaveValue("");
  });

  it("allows decimal drafts, decimal values and negative differentials", () => {
    render(<Example decimal />);
    const input = screen.getByRole("textbox", { name: "Numeric entry" });
    expect(input).toHaveAttribute("inputmode", "decimal");
    for (const value of ["72", "72.", "72.4", "-", "-2.3", "", ".5", "12.345"]) {
      fireEvent.change(input, { target: { value } });
      expect(input).toHaveValue(value);
    }
    fireEvent.change(input, { target: { value: "72.4.1" } });
    expect(input).toHaveValue("12.345");
  });

  it("blocks minus signs on positive-only fields", () => {
    render(<Example allowNegative={false} />);
    const input = screen.getByRole("textbox", { name: "Numeric entry" });
    fireEvent.change(input, { target: { value: "113" } });
    fireEvent.change(input, { target: { value: "-113" } });
    expect(input).toHaveValue("113");
  });
});
