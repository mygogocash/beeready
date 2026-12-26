"use client";
import { Dialog as D } from "@base-ui/react/dialog";
import type { CSSProperties, ReactElement, ReactNode } from "react";
import { cx } from "./cx";
import { Icon } from "./icons";

export interface DialogProps {
  trigger?: ReactElement;
  title: string;
  description?: string;
  children?: ReactNode;
  footer?: ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  width?: number;
  /** Fills the screen on a phone, with the footer at the bottom. */
  fullOnPhone?: boolean;
}

/** BR dialog: whole-page scrim, title bar, body, footer bar; it rises in and fades out. */
export function Dialog({ trigger, title, description, children, footer, open, onOpenChange, width = 520, fullOnPhone }: DialogProps) {
  return (
    <D.Root open={open} onOpenChange={onOpenChange ? (o) => onOpenChange(o) : undefined}>
      {trigger && <D.Trigger render={trigger} />}
      <D.Portal>
        <D.Backdrop className="fixed inset-0 z-40 bg-fu-scrim transition-opacity duration-200 data-[ending-style]:opacity-0 data-[starting-style]:opacity-0" />
        <D.Popup
          style={{ "--w": `min(${width}px, calc(100vw - 32px))` } as CSSProperties}
          className={cx("fixed w-(--w) left-1/2 top-[12vh] z-50 max-h-[80vh] -translate-x-1/2 overflow-auto rounded-fu-xl bg-fu-surface shadow-fu-overlay outline-none transition-[opacity,transform] duration-200 data-[ending-style]:translate-y-2 data-[ending-style]:opacity-0 data-[starting-style]:translate-y-2 data-[starting-style]:scale-[.98] data-[starting-style]:opacity-0", fullOnPhone && "max-sm:inset-0 max-sm:flex max-sm:max-h-none max-sm:w-full max-sm:translate-x-0 max-sm:flex-col max-sm:rounded-none")}
        >
          <div className="flex items-start gap-3 border-b border-fu-line px-5 py-4">
            <div className="min-w-0 flex-1">
              <D.Title className="text-[20px] font-bold leading-7 text-fu-ink">{title}</D.Title>
              {description && <D.Description className="text-[12px] text-fu-faint">{description}</D.Description>}
            </div>
            <D.Close aria-label="ปิด" className="br-press rounded-fu-sm p-1.5 text-fu-muted hover:bg-fu-hover hover:text-fu-ink">
              <Icon name="x" size={18} />
            </D.Close>
          </div>
          {children && <div className="flex flex-col gap-4 px-5 py-4">{children}</div>}
          {footer && <div className="mt-auto flex justify-end gap-2 border-t border-fu-line px-5 py-3">{footer}</div>}
        </D.Popup>
      </D.Portal>
    </D.Root>
  );
}
