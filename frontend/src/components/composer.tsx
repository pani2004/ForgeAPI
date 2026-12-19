import { ArrowUp } from "lucide-react"
import { forwardRef, useEffect, useImperativeHandle, useRef, useId } from "react"

import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

export type ComposerHandle = { focus: () => void }

type Props = {
  value: string
  onChange: (value: string) => void
  onSubmit: () => void
  placeholder: string
  submitLabel: string
  disabled?: boolean
  canSubmit?: boolean
  /** Allow sending an empty message (e.g. Enter approves as-is). */
  allowEmpty?: boolean
  maxLength?: number
  hint?: React.ReactNode
  size?: "large" | "dock"
  /** Extra controls shown left of the send button. */
  actions?: React.ReactNode
}

export const Composer = forwardRef<ComposerHandle, Props>(function Composer(
  { value, onChange, onSubmit, placeholder, submitLabel, disabled, canSubmit = true, allowEmpty = false, maxLength, hint, size = "dock", actions },
  ref,
) {
  const area = useRef<HTMLTextAreaElement>(null)
  const inputId = useId()
  useImperativeHandle(ref, () => ({ focus: () => area.current?.focus() }))

  // Grow with the content up to a cap, like a message box.
  useEffect(() => {
    const el = area.current
    if (!el) return
    el.style.height = "auto"
    el.style.height = `${Math.min(el.scrollHeight, size === "large" ? 320 : 220)}px`
  }, [value, size])

  const ready = canSubmit && !disabled && (allowEmpty || value.trim().length > 0)
  const nearLimit = maxLength !== undefined && value.length > maxLength * 0.9

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        if (ready) onSubmit()
      }}
      className={cn(
        "rounded-2xl border border-rule-strong/70 bg-surface shadow-composer transition-colors focus-within:border-rule-strong",
        disabled && "opacity-70",
      )}
    >
      <label className="sr-only" htmlFor={inputId}>{placeholder}</label>
      <textarea
        id={inputId}
        ref={area}
        value={value}
        rows={size === "large" ? 3 : 1}
        maxLength={maxLength}
        disabled={disabled}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault()
            if (ready) onSubmit()
          }
        }}
        className={cn(
          "block w-full resize-none bg-transparent px-4 pt-3.5 text-ink outline-none placeholder:text-ink-muted focus-visible:outline-none disabled:cursor-not-allowed",
          size === "large" ? "min-h-24 text-[16px] leading-relaxed" : "min-h-11 text-[15px]",
        )}
      />
      <div className="flex items-center justify-between gap-3 px-3 pt-1 pb-3">
        <div className="min-w-0 truncate text-[13px] text-ink-muted">
          {nearLimit ? `${value.length.toLocaleString()} / ${maxLength!.toLocaleString()} characters` : hint}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {actions}
          <Button
            type="submit"
            size="icon"
            disabled={!ready}
            aria-label={submitLabel}
            title={submitLabel}
            className="size-9 rounded-xl"
          >
            <ArrowUp aria-hidden />
          </Button>
        </div>
      </div>
    </form>
  )
})
