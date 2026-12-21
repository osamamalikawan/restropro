"use client";
import { useEffect, useState } from "react";

/** Amount box for a cart line (up to 2 decimals). The value is applied on Enter / leaving the box, so
 *  rounding the quantity never rewrites the text while the cashier is still typing. */
export function MoneyInput({
  value,
  onChange,
  label,
  className = "",
}: {
  value: number;
  onChange: (n: number) => void;
  label: string;
  className?: string;
}) {
  const [text, setText] = useState(String(value));
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    if (parseFloat(text) !== value) setText(String(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  return (
    <input
      type="text"
      inputMode="decimal"
      aria-label={label}
      value={text}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => {
        const v = e.target.value.replace(",", ".");
        if (!/^\d{0,7}(\.\d{0,2})?$/.test(v)) return;
        setText(v);
        setDirty(true);
      }}
      onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
      onBlur={() => {
        const n = parseFloat(text);
        if (dirty && n > 0) onChange(n);
        setDirty(false);
        // show what is really on the line (empty / 0 goes back; an amount may round to the nearest quantity)
        setText(String(value));
      }}
      className={`rounded-md border border-line bg-surface py-1 font-mono text-sm font-semibold outline-none focus:border-chili-500 ${className}`}
    />
  );
}
