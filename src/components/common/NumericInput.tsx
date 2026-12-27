import type { ComponentPropsWithoutRef } from "react";
import { isNumericDraft } from "../../utils/numericInput";

type Props = Omit<ComponentPropsWithoutRef<"input">, "type" | "inputMode" | "step" | "min" | "max"> & {
  decimal?: boolean;
  allowNegative?: boolean;
};

/**
 * Numeric entry without the browser's spin buttons, arrow-key increments or
 * mouse-wheel increments. Existing business validation still checks ranges.
 */
export default function NumericInput({ decimal = false, allowNegative = true, onChange, ...props }: Props) {
  return (
    <input
      {...props}
      type="text"
      inputMode={decimal ? "decimal" : "numeric"}
      onChange={(event) => {
        if (isNumericDraft(event.target.value, decimal, allowNegative)) onChange?.(event);
      }}
    />
  );
}
