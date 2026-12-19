import { cn } from "@/lib/utils"

/**
 * ForgeAPI's mark: an anvil face seen from above with a struck bar, drawn in ink.
 * `working` swaps the bar to the temper color; it never animates.
 */
export function BrandMark({ className, working = false }: { className?: string; working?: boolean }) {
  return (
    <svg viewBox="0 0 28 28" className={cn("shrink-0", className)} aria-hidden>
      <rect width="28" height="28" rx="8" className="fill-ink" />
      <path d="M7 10.5h14l-2.2 3.2H15v4.8h3V21h-8v-2.5h3v-4.8H9.2z" className="fill-ground" />
      <rect x="9" y="6.5" width="10" height="2" rx="1" className={working ? "fill-temper" : "fill-ground"} />
    </svg>
  )
}

export function Wordmark() {
  return (
    <span className="flex items-center gap-2">
      <BrandMark className="size-6" />
      <span className="font-serif text-[18px] font-semibold tracking-[-0.01em]">ForgeAPI</span>
    </span>
  )
}
