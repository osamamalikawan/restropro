"use client";
import { useCallback, useRef, useState } from "react";
import { Modal, btnGhost } from "@/components/ui/modal";

type AskOptions = { title?: string; message: React.ReactNode; confirmLabel?: string; cancelLabel?: string; danger?: boolean };
type TellOptions = { title?: string; message: React.ReactNode; okLabel?: string };
type State = { kind: "ask"; opts: AskOptions } | { kind: "tell"; opts: TellOptions } | null;

/** In-app replacement for window.confirm() / window.alert(): the browser's own dialogs look foreign, can be switched
 *  off by the browser, and do not work properly inside the desktop app.
 *
 *    const { ask, tell, dialog } = useConfirm();
 *    if (!(await ask({ title: "Remove item?", message: "...", confirmLabel: "Remove", danger: true }))) return;
 *    await tell({ message: "That didn't work: ..." });
 *    ...
 *    return <>{...}{dialog}</>;           // render `dialog` once somewhere in the component
 */
export function useConfirm() {
  const [state, setState] = useState<State>(null);
  const resolver = useRef<((v: boolean) => void) | null>(null);

  const ask = useCallback(
    (opts: AskOptions | string) =>
      new Promise<boolean>((resolve) => {
        resolver.current = resolve;
        setState({ kind: "ask", opts: typeof opts === "string" ? { message: opts } : opts });
      }),
    []
  );
  const tell = useCallback(
    (opts: TellOptions | string) =>
      new Promise<void>((resolve) => {
        resolver.current = () => resolve();
        setState({ kind: "tell", opts: typeof opts === "string" ? { message: opts } : opts });
      }),
    []
  );

  function close(answer: boolean) {
    resolver.current?.(answer);
    resolver.current = null;
    setState(null);
  }

  const o = state?.opts;
  const dialog = (
    <Modal
      open={!!state}
      onClose={() => close(false)}
      title={o?.title ?? (state?.kind === "ask" ? "Are you sure?" : "Notice")}
      width="max-w-sm"
      footer={
        state?.kind === "ask" ? (
          <>
            <button onClick={() => close(false)} className={btnGhost}>
              {(o as AskOptions).cancelLabel ?? "Cancel"}
            </button>
            <button
              onClick={() => close(true)}
              autoFocus
              className={`rounded-lg px-4 py-2 text-sm font-semibold text-white ${(o as AskOptions).danger ? "bg-crimson-500 hover:bg-crimson-600" : "bg-chili-500 hover:bg-chili-600"}`}
            >
              {(o as AskOptions).confirmLabel ?? "Confirm"}
            </button>
          </>
        ) : (
          <button onClick={() => close(true)} autoFocus className="rounded-lg bg-chili-500 px-4 py-2 text-sm font-semibold text-white hover:bg-chili-600">
            {(o as TellOptions | undefined)?.okLabel ?? "OK"}
          </button>
        )
      }
    >
      <div className="whitespace-pre-line text-sm text-ink-mid">{o?.message}</div>
    </Modal>
  );
  return { ask, tell, dialog };
}
