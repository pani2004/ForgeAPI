import { Highlight, type PrismTheme } from "prism-react-renderer"
import { memo } from "react"

import { languageFor } from "@/lib/languages"
import { cn } from "@/lib/utils"

// Colors come from CSS variables, so one theme object serves light and dark.
const theme: PrismTheme = {
  plain: { color: "var(--ink)", backgroundColor: "transparent" },
  styles: [
    { types: ["comment", "prolog", "doctype", "cdata"], style: { color: "var(--code-comment)", fontStyle: "italic" } },
    { types: ["keyword", "atrule", "important", "builtin", "selector", "tag"], style: { color: "var(--code-keyword)" } },
    { types: ["string", "char", "attr-value", "regex", "inserted"], style: { color: "var(--code-string)" } },
    { types: ["number", "boolean", "constant", "symbol", "deleted"], style: { color: "var(--code-number)" } },
    { types: ["function", "class-name", "decorator", "attr-name"], style: { color: "var(--code-function)" } },
    { types: ["punctuation", "operator"], style: { color: "var(--ink-muted)" } },
  ],
}

export const CodeView = memo(function CodeView({ path, code, wrap }: { path: string; code: string; wrap: boolean }) {
  const source = code.replace(/\n$/, "")
  return (
    <Highlight theme={theme} code={source} language={languageFor(path)}>
      {({ tokens, getLineProps, getTokenProps }) => (
        <pre className="min-w-0 py-3 font-mono text-[13px] leading-[1.6]" aria-label={`Contents of ${path}`}>
          <code className="block">
            {tokens.map((line, i) => {
              const { className: lineClass, ...lineProps } = getLineProps({ line })
              return (
                <div key={i} {...lineProps} className={cn("grid grid-cols-[3.25rem_1fr]", lineClass)}>
                  <span className="pr-4 text-right text-ink-muted select-none tabular-nums">{i + 1}</span>
                  <span className={cn("pr-6", wrap ? "break-all whitespace-pre-wrap" : "whitespace-pre")}>
                    {line.map((token, j) => <span key={j} {...getTokenProps({ token })} />)}
                    {line.length === 1 && line[0].empty ? " " : null}
                  </span>
                </div>
              )
            })}
          </code>
        </pre>
      )}
    </Highlight>
  )
})
