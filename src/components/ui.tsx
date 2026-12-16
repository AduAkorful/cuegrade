"use client";
import { useEffect, useId, useRef, type ReactNode } from "react";
export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");
export const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const svg = (d: ReactNode) => (
  <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
    {d}
  </svg>
);
export const Icon = {
  play: svg(<path d="M5 2.5v15l13-7.5z" fill="currentColor" />),
  pause: svg(<path d="M4 3h4v14H4zM12 3h4v14h-4z" fill="currentColor" />),
  send: svg(<path d="M10 17V4M4.5 9.5 10 4l5.5 5.5" fill="none" stroke="currentColor" strokeWidth="2.4" />),
  close: svg(<path d="m4.5 4.5 11 11m0-11-11 11" fill="none" stroke="currentColor" strokeWidth="2.2" />),
};
export function Modal({
  title,
  children,
  onClose,
  wide,
  footer,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  wide?: boolean;
  footer?: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null),
    id = useId(),
    close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });
  useEffect(() => {
    const d = ref.current!,
      back = document.activeElement as HTMLElement | null;
    if (!d.open) d.showModal();
    return () => {
      d.close();
      if (back?.isConnected) back.focus();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby={id}
      onCancel={(e) => {
        e.preventDefault();
        close.current();
      }}
      className={cx("modal", wide && "wide")}
    >
      <header>
        <h2 id={id}>{title}</h2>
        <button className="icon" onClick={onClose} aria-label="Close">
          {Icon.close}
        </button>
      </header>
      <div className="body">{children}</div>
      {footer && <footer>{footer}</footer>}
    </dialog>
  );
}
export const Problem = ({ children }: { children: ReactNode }) => (
  <p role="alert" className="problem">
    {children}
  </p>
);
