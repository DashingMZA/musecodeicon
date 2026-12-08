/** Figma design links: parsed for the /figma command, which attaches the design to a turn. */

export interface FigmaLink {
  kind: "design" | "file" | "proto" | "board";
  /** The file key from the URL path. */
  key: string;
  /** A `node-id` query value when the link points at one frame. */
  nodeId: string | null;
  /** The link as pasted. */
  url: string;
}

const FIGMA_RE = /^https?:\/\/(?:www\.)?figma\.com\/(design|file|proto|board)\/([A-Za-z0-9]+)/;

/** A Figma design, file, prototype or board link, or null for anything else. */
export function parseFigmaUrl(raw: string): FigmaLink | null {
  const url = raw.trim();
  const match = FIGMA_RE.exec(url);
  if (!match) {
    return null;
  }
  let nodeId: string | null = null;
  try {
    nodeId = new URL(url).searchParams.get("node-id");
  } catch {
    nodeId = null;
  }
  return { kind: match[1] as FigmaLink["kind"], key: match[2] as string, nodeId, url };
}

/** The mention a /figma turn carries: titled when the metadata arrived, bare when it did not. */
export function figmaMention(link: FigmaLink, meta: { title: string | null; author: string | null }): string {
  const what = link.kind === "board" ? "FigJam board" : link.kind === "proto" ? "Figma prototype" : "Figma design";
  const named = meta.title ? ` "${meta.title}"` : "";
  const by = meta.author ? ` by ${meta.author}` : "";
  const node = link.nodeId ? ` (node ${link.nodeId})` : "";
  return `${what}${named}${by}${node}: ${link.url}`;
}
