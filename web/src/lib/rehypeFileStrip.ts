// Gathers the pictures, clips and sounds a reply names that are files on the machine, and
// ends the document with one node that lists them, for Markdown.tsx to draw as a strip.
// Last in the plugin list: the paths in the text are links by then (rehypeFilePaths).
import { mediaKindFor } from './language.ts';
import { markdownFileUrl, markdownImageTarget, markdownLinkPath, markdownLinkSession } from './markdownImage.ts';

interface HastNode {
  type: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
}

const text = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined);

/** The file an element names. Addresses are still as written here: react-markdown cleans them up after the plugins. */
function fileOf(node: HastNode): string | null {
  const { dataFilepath, href, src } = node.properties ?? {};
  if (node.tagName === 'img') {
    const written = text(src);
    const target = markdownImageTarget(written && (markdownFileUrl(written) ?? written), 'about:blank');
    return target.kind === 'path' ? target.path : null;
  }
  if (node.tagName !== 'a') return null;
  const named = text(dataFilepath);
  if (named) return named;
  const written = text(href);
  if (!written || markdownLinkSession(written)) return null;
  return markdownLinkPath(markdownFileUrl(written) ?? written);
}

/** The media files a document names, in order and each once. Code blocks name none. */
export function mediaFilesIn(tree: HastNode): string[] {
  const files = new Set<string>();
  const walk = (node: HastNode) => {
    if (node.tagName === 'pre') return;
    const file = fileOf(node)
      ?.replace(/:\d+(?::\d+)?$/, '')
      .replace(/^\.\//, '');
    const kind = file && mediaKindFor(file);
    if (kind && kind !== 'pdf') files.add(file);
    node.children?.forEach(walk);
  };
  walk(tree);
  return [...files];
}

export function rehypeFileStrip() {
  return (tree: HastNode) => {
    const files = mediaFilesIn(tree);
    if (files.length) tree.children?.push({ type: 'element', tagName: 'div', properties: { dataFiles: files }, children: [] });
  };
}
