"use client";
import { useState } from "react";
import { splitName } from "@/lib/sales/item-name";

/** The item name with a small box in place of each editable number. */
export function NameEditor({ name, onChange }: { name: string; onChange: (name: string) => void }) {
  const parts = splitName(name);
  const [draft, setDraft] = useState<{ at: number; text: string } | null>(null); // lets a box be empty while typing

  return (
    <div dir="auto" className="text-sm font-semibold leading-9">
      {parts.map((part, i) =>
        i % 2 === 0 ? (
          <span key={i}>{part}</span>
        ) : (
          <input
            key={i}
            type="text"
            inputMode="numeric"
            aria-label={`Number ${(i + 1) / 2} in ${name}`}
            value={draft?.at === i ? draft.text : part}
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => {
              const text = e.target.value;
              if (!/^\d{0,4}$/.test(text)) return;
              setDraft({ at: i, text });
              if (text) onChange(parts.map((p, j) => (j === i ? text : p)).join(""));
            }}
            onBlur={() => setDraft(null)} // left empty: the last number comes back
            onKeyDown={(e) => {
              if (e.key !== "Enter") return;
              e.preventDefault();
              e.stopPropagation();
              e.currentTarget.blur();
            }}
            className="mx-1 w-12 rounded-md border border-line bg-surface py-0.5 text-center text-sm font-semibold leading-normal outline-none focus:border-chili-500"
          />
        )
      )}
    </div>
  );
}
