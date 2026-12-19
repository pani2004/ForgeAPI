// Light / dark / system theme, stored per browser and applied as a class on <html>.
import { readItem, writeItem } from "@/lib/storage"
import { useEffect, useState } from "react"

export type ThemePref = "light" | "dark" | "system"
const STORAGE = "forgeapi.theme"
const media = () => window.matchMedia("(prefers-color-scheme: dark)")

export function getThemePref(): ThemePref {
  const v = readItem(STORAGE)
  return v === "light" || v === "dark" ? v : "system"
}

function apply(pref: ThemePref) {
  const dark = pref === "dark" || (pref === "system" && media().matches)
  document.documentElement.classList.toggle("dark", dark)
}

/** Call once before first render to avoid a flash of the wrong theme. */
export function initTheme() {
  apply(getThemePref())
}

export function useTheme(): [ThemePref, (p: ThemePref) => void, boolean] {
  const [pref, setPref] = useState<ThemePref>(getThemePref)
  const [isDark, setIsDark] = useState(() => document.documentElement.classList.contains("dark"))

  useEffect(() => {
    const sync = () => {
      apply(pref)
      setIsDark(document.documentElement.classList.contains("dark"))
    }
    sync()
    const m = media()
    m.addEventListener("change", sync)
    return () => m.removeEventListener("change", sync)
  }, [pref])

  const update = (p: ThemePref) => {
    writeItem(STORAGE, p === "system" ? null : p)
    setPref(p)
  }
  return [pref, update, isDark]
}
