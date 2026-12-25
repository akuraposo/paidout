"use client";

import { useEffect, useRef } from "react";
import { primaryButton, secondaryButton } from "./ui";

/** Asks before something that cannot be undone. Mount it to open it. */
export function ConfirmDialog({
  title,
  text,
  keepLabel,
  confirmLabel,
  onConfirm,
  onClose,
}: {
  title: string;
  text: string;
  keepLabel: string;
  confirmLabel: string;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => dialog.current?.showModal(), []);

  return (
    <dialog
      ref={dialog}
      aria-labelledby="confirm-title"
      aria-describedby="confirm-text"
      onClose={onClose}
      className="m-auto w-[calc(100%-2rem)] max-w-[440px] rounded-panel bg-panel p-5 break-words text-ink backdrop:bg-ink/40 md:p-7"
    >
      <h2 id="confirm-title" className="text-panel-title">
        {title}
      </h2>
      <p id="confirm-text" className="mt-3 text-muted-ink">
        {text} You cannot undo this.
      </p>
      <div className="mt-6 flex flex-col gap-3 sm:flex-row">
        <button
          type="button"
          className={secondaryButton}
          onClick={() => {
            // close() puts the focus back on the button that opened this. Its event can arrive late.
            dialog.current?.close();
            onClose();
          }}
        >
          {keepLabel}
        </button>
        <button type="button" className={primaryButton} onClick={onConfirm}>
          {confirmLabel}
        </button>
      </div>
    </dialog>
  );
}
