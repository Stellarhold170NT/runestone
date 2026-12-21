// Workspace scoping for the runestone journal: an event or session belongs to
// this plugin's store only when its directory sits inside the plugin root.
// Comparison is separator-, trailing-slash-, and (on Windows) case-insensitive.

export function isInside(root: string, target: string): boolean {
  const norm = (path: string): string => {
    let normalized = path.replaceAll("\\", "/")
    if (!normalized.endsWith("/")) normalized += "/"
    return process.platform === "win32" ? normalized.toLowerCase() : normalized
  }
  const base = norm(root)
  const candidate = norm(target)
  return candidate === base || candidate.startsWith(base)
}
