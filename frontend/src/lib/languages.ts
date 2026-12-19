// File extension to Prism grammar (prism-react-renderer's bundled set).
const byExtension: Record<string, string> = {
  py: "python", ts: "tsx", tsx: "tsx", js: "jsx", jsx: "jsx", mjs: "jsx", cjs: "jsx",
  go: "go", rs: "rust", kt: "kotlin", kts: "kotlin", swift: "swift", c: "c", h: "c",
  cpp: "cpp", cc: "cpp", hpp: "cpp", java: "clike", cs: "clike", php: "clike",
  json: "json", yml: "yaml", yaml: "yaml", md: "markdown", sql: "sql", graphql: "graphql",
  gql: "graphql", css: "css", html: "markup", xml: "markup", svg: "markup",
}

export function languageFor(path: string): string {
  const name = path.split("/").at(-1)?.toLowerCase() ?? ""
  const ext = name.includes(".") ? name.split(".").at(-1)! : ""
  return byExtension[ext] ?? "plain"
}
