// Marks the code, quotes and tables of a reply with where each stands in the Markdown it came
// from, so that pointing at one can copy it as written (components/CopyBlocks.tsx).

interface HastNode {
  type: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
  position?: { start: { offset?: number }; end: { offset?: number } };
}

/** What stands apart from the text and is taken as it is. Paragraphs and lists are for reading. */
const COPIED = new Set(['blockquote', 'table', 'pre']);

function mark(node: HastNode) {
  for (const child of node.children ?? []) {
    const start = child.position?.start.offset;
    const end = child.position?.end.offset;
    if (COPIED.has(child.tagName ?? '') && start !== undefined && end !== undefined) {
      child.properties = { ...child.properties, dataSrc: `${start}-${end}` };
    } else {
      // A list can hold one.
      mark(child);
    }
  }
}

export function rehypeSourceSpans() {
  return (tree: HastNode) => mark(tree);
}
