// Old tool ids that became presets of a merged tool. Kept tiny and import-free: it is read by the main bundle (router, recents) and by tools/index.ts.
// `rotate` and `add-pages` stay real (hidden) tools for workflow steps, but user navigation to them lands on "pages": workflows call the tool
// modules through the registry (tools/wf-custom.ts), never through the route, so aliases never affect a saved workflow.
export const ALIASES: Record<string, string> = {
  "pdf-to-word": "convert?to=docx",
  "pdf-to-excel": "convert?to=xlsx",
  "pdf-to-ppt": "convert?to=pptx",
  "pdf-to-markdown": "convert?to=md",
  "pdf-to-text": "convert?to=txt",
  "pdf-to-images": "convert?to=images",
  protect: "password?do=add",
  unprotect: "password?do=remove",
  organize: "pages",
  rotate: "pages?do=rotate",
  extract: "pages?do=extract",
  "add-pages": "pages?do=blank",
  "remove-blank": "pages?do=find-blank",
};

/** "protect" gives "password?do=add"; a route that is not an alias comes back unchanged. `route` has no "#/"; a query on it is kept after the preset's. */
export function resolveAlias(route: string): string {
  const [id, query] = route.split("?");
  if (!Object.hasOwn(ALIASES, id)) return route;
  const to = ALIASES[id];
  return query ? `${to}${to.includes("?") ? "&" : "?"}${query}` : to;
}

/** A route preset (`params.get(name)`) when it is one of `allowed`, else `fallback`. The query is untrusted text. */
export const presetOf = (params: URLSearchParams, name: string, allowed: readonly string[], fallback: string): string => {
  const v = params.get(name);
  return v !== null && allowed.includes(v) ? v : fallback;
};
