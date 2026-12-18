// The few controls the Scanner needs, drawn with the design tokens. Touch targets are 44 px
// (ui-plan section 1) like the web app's, though the Scanner is a mouse-and-keyboard window.

import type { ComponentProps, ReactNode } from "react";

type ButtonVariant = "default" | "outline" | "ghost";

const BUTTON_BASE =
  "inline-flex min-h-11 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-md px-4 py-2 text-body font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-50";

const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  default: "bg-primary text-primary-foreground hover:opacity-90",
  outline: "border border-primary text-primary hover:bg-accent",
  ghost: "text-foreground hover:bg-accent hover:text-accent-foreground",
};

export function Button({
  variant = "default",
  className = "",
  type = "button",
  ...props
}: ComponentProps<"button"> & { variant?: ButtonVariant }) {
  return <button type={type} className={`${BUTTON_BASE} ${BUTTON_VARIANTS[variant]} ${className}`} {...props} />;
}

const INPUT_CLASS =
  "w-full rounded-md border border-input bg-card px-3 py-2 text-body text-card-foreground outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring aria-[invalid=true]:border-destructive disabled:opacity-50";

/** A labelled field. `hint` and `error` are linked to the control with aria-describedby. */
export function Field({
  id,
  label,
  hint,
  error,
  children,
}: {
  id: string;
  label: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  /** Gets the props that wire the label, hint and error to the control. */
  children: (control: { id: string; "aria-describedby": string | undefined; "aria-invalid": true | undefined }) => ReactNode;
}) {
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(" ") || undefined;
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-body font-semibold text-foreground">
        {label}
      </label>
      {children({ id, "aria-describedby": describedBy, "aria-invalid": error ? true : undefined })}
      {hint ? (
        <p id={hintId} className="text-small text-muted-foreground">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={errorId} role="alert" className="text-small text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function TextInput({ className = "", ...props }: ComponentProps<"input">) {
  return <input className={`${INPUT_CLASS} ${className}`} {...props} />;
}

export function TextArea({ className = "", ...props }: ComponentProps<"textarea">) {
  return <textarea className={`${INPUT_CLASS} ${className}`} {...props} />;
}

export function Note({ children }: { children: ReactNode }) {
  return <p className="text-small text-muted-foreground">{children}</p>;
}

type NoticeTone = "info" | "warning" | "success";

const NOTICE_TONES: Record<NoticeTone, string> = {
  info: "border-border bg-secondary text-secondary-foreground",
  warning: "border-destructive text-foreground",
  success: "border-success text-foreground",
};

/** A short message in a box. `status` announces it when it appears. */
export function Notice({ tone = "info", children, ...props }: ComponentProps<"div"> & { tone?: NoticeTone }) {
  return (
    <div className={`rounded-md border px-3 py-2 text-small ${NOTICE_TONES[tone]}`} {...props}>
      {children}
    </div>
  );
}
