import {
  useLayoutEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import type { ApiError } from "../shared/types.ts";

const paths = {
  split:
    "M5 5v4a3 3 0 0 0 3 3h8m-4-4 4 4-4 4M5 19v-4a3 3 0 0 1 3-3m9-7h2v14h-2",
  plus: "M12 5v14M5 12h14",
  groups:
    "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2m20 0v-2a4 4 0 0 0-3-3.9M16 3.2a4 4 0 0 1 0 7.6M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z",
  arrow: "M4 12h15m-6-6 6 6-6 6",
  chevron: "m9 6 6 6-6 6",
  grid: "M3 3h7v7H3zm11 0h7v7h-7zM3 14h7v7H3zm11 0h7v7h-7z",
  receipt: "M5 3l3 2 4-2 4 2 3-2v18l-3-2-4 2-4-2-3 2zm4 5h6m-6 4h6m-6 4h3",
  transfer: "M4 7h16m-4-4 4 4-4 4M20 17H4m4-4-4 4 4 4",
  check: "m5 12 4 4L19 6",
  x: "m6 6 12 12M18 6 6 18",
  settings: "M4 7h16M4 17h16M8 4v6m8 4v6",
  mail: "M3 5h18v14H3zm0 1 9 7 9-7",
  pencil: "m14 5 5 5m-15 10 4-.7L20 7l-4-4L4 15z",
  trash: "M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 4v5m4-5v5",
  spark: "M12 2v6m0 8v6M2 12h6m8 0h6M5 5l3 3m8 8 3 3M19 5l-3 3m-8 8-3 3",
};
export function Icon({
  name,
  size = 20,
}: {
  name: keyof typeof paths;
  size?: number;
}) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  );
}

const rupees = new Intl.NumberFormat("en-IN");
export function decimalText(value: number | string) {
  const n = BigInt(value),
    absolute = n < 0n ? -n : n;
  return `${n < 0n ? "-" : ""}${absolute / 100n}.${String(absolute % 100n).padStart(2, "0")}`;
}
export function money(value: number | string) {
  const n = BigInt(value),
    absolute = n < 0n ? -n : n;
  return `${n < 0n ? "−" : ""}₹${rupees.format(absolute / 100n)}.${String(absolute % 100n).padStart(2, "0")}`;
}
export function today() {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
export function dateLabel(date: string) {
  const calendar = date.length === 10;
  return new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    ...(calendar ? { timeZone: "UTC" } : {}),
  }).format(new Date(calendar ? `${date}T00:00:00Z` : date));
}

export class RequestError extends Error {
  constructor(public error: ApiError) {
    super(error.message);
  }
}
export async function request<T>(path: string, options?: RequestInit) {
  const response = await fetch(`/api${path}`, options);
  const json = await response.json();
  if (!response.ok) throw new RequestError(json.error);
  return json as T;
}
export function problem(error: unknown) {
  return error instanceof RequestError
    ? error.error
    : {
        code: "unavailable",
        message:
          "Could not reach SplitEasy. Check your connection and try again.",
      };
}

export type Action = { method: string; path: string; body?: unknown };
export const submissionKey = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(20)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
export type FormApi = {
  error?: ApiError;
  issue: (field: string) => string | undefined;
  send: (action: Action) => void;
  saving: boolean;
};
export function Modal({
  title,
  kicker,
  close,
  saved,
  children,
}: {
  title: string;
  kicker: string;
  close: () => void;
  saved: (result: { id?: number }) => void;
  children: (api: FormApi) => ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const attempt = useRef<{ fingerprint: string; key: string }>(null);
  const busy = useRef(false);
  const [error, setError] = useState<ApiError>();
  const [saving, setSaving] = useState(false);
  const label = useId();
  useLayoutEffect(() => {
    const node = dialog.current!;
    const trigger = document.activeElement;
    node.showModal();
    node.querySelector<HTMLElement>("[data-initial-focus]")?.focus();
    return () => {
      node.close();
      if (trigger instanceof HTMLElement && trigger.isConnected)
        trigger.focus();
    };
  }, []);
  async function send({ method, path, body }: Action) {
    if (busy.current) return;
    const fingerprint = JSON.stringify({ method, path, body });
    if (!attempt.current || attempt.current.fingerprint !== fingerprint)
      attempt.current = { fingerprint, key: submissionKey() };
    busy.current = true;
    setSaving(true);
    setError(undefined);
    try {
      saved(
        await request(path, {
          method,
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": attempt.current.key,
          },
          body: body === undefined ? undefined : JSON.stringify(body),
        }),
      );
    } catch (error) {
      setError(problem(error));
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }
  return (
    <dialog
      ref={dialog}
      className="dialog"
      aria-labelledby={label}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy.current) close();
      }}
    >
      <div className="dialog-head">
        <div>
          <p className="eyebrow">{kicker}</p>
          <h2 id={label}>{title}</h2>
        </div>
        <button
          type="button"
          className="icon-button"
          aria-label="Close dialog"
          disabled={saving}
          onClick={close}
        >
          <Icon name="x" />
        </button>
      </div>
      {error && !error.fields && (
        <div className="error-banner" role="alert">
          {error.message}
        </div>
      )}
      {children({
        error,
        issue: (field) => error?.fields?.[field],
        send,
        saving,
      })}
    </dialog>
  );
}

export function Field({
  label,
  error,
  children,
}: {
  label: string;
  error?: string;
  children: (props: {
    id: string;
    "aria-invalid"?: true;
    "aria-describedby"?: string;
  }) => ReactNode;
}) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {children({
        id,
        "aria-invalid": error ? true : undefined,
        "aria-describedby": error ? `${id}-error` : undefined,
      })}
      {error && (
        <span id={`${id}-error`} role="alert" className="field-error">
          {error}
        </span>
      )}
    </div>
  );
}

export function Form({
  children,
  api,
  label,
  close,
  submit,
  danger = false,
}: {
  children?: ReactNode;
  api: FormApi;
  label: string;
  close: () => void;
  submit: (event: FormEvent<HTMLFormElement>) => void;
  danger?: boolean;
}) {
  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        submit(event);
      }}
    >
      <fieldset className="unboxed" disabled={api.saving}>
        {children}
      </fieldset>
      {api.issue("body") && (
        <p role="alert" className="field-error">
          {api.issue("body")}
        </p>
      )}
      <div className="dialog-footer">
        <button
          type="button"
          className="button secondary"
          disabled={api.saving}
          onClick={close}
        >
          Cancel
        </button>
        <button
          className={`button ${danger ? "danger" : "primary"}`}
          disabled={api.saving}
        >
          {api.saving ? "Saving…" : label}
        </button>
      </div>
    </form>
  );
}

export function Empty({
  icon,
  title,
  text,
  action,
}: {
  icon: keyof typeof paths;
  title: string;
  text: string;
  action?: ReactNode;
}) {
  return (
    <div className="empty">
      <span className="empty-icon">
        <Icon name={icon} size={24} />
      </span>
      <h3>{title}</h3>
      <p>{text}</p>
      {action}
    </div>
  );
}

export function Avatar({ name, id }: { name: string; id: number }) {
  return (
    <span aria-hidden="true" className={`avatar shade-${id % 4}`}>
      {name
        .trim()
        .split(/\s+/)
        .slice(0, 2)
        .map((n) => Array.from(n)[0]?.toUpperCase())
        .join("")}
    </span>
  );
}
