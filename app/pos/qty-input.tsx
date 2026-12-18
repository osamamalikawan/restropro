"use client";
import { useEffect, useState } from "react";

/** Quantity box for a cart line. Accepts fractions (0.7, 1.3) up to 2 decimals, matching the database. */
export function QtyInput({ value, onChange, label }: { value: number; onChange: (n: number) => void; label?: string }) {
  const [text, setText] = useState(String(value));

  // keep the box in step when the +/- buttons (or an edit) change the quantity from outside
  useEffect(() => {
    if (parseFloat(text) !== value) setText(String(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  return (
    <input
      type="text"
      inputMode="decimal"
      aria-label={label ? `Quantity of ${label}` : "Quantity"}
      value={text}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => {
        const v = e.target.value.replace(",", ".");
        if (!/^\d{0,3}(\.\d{0,2})?$/.test(v)) return; // digits, one dot, at most 2 decimals
        setText(v);
        const n = parseFloat(v);
        if (Number.isFinite(n) && n > 0) onChange(n); // totals update as you type
      }}
      onBlur={() => {
        const n = parseFloat(text);
        setText(n > 0 ? String(n) : String(value)); // empty or 0: put the old quantity back (use - to remove a line)
      }}
      className="w-12 rounded-md border border-line bg-surface py-1 text-center text-sm font-semibold outline-none focus:border-chili-500"
    />
  );
}
