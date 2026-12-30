import { memo, useEffect, useMemo, useState } from 'react';
import ReactMarkdown, { defaultUrlTransform, type Components } from 'react-markdown';
import type { PluggableList } from 'unified';
import remarkGfm from 'remark-gfm';
import rehypeHighlight from 'rehype-highlight';
import { Typography } from '@mantine/core';
import { assetFileKind, isExternalHref } from '@lines/shared';
import { rehypeFilePaths } from '../lib/rehypeFilePaths';
import { rehypeColorSwatches } from '../lib/rehypeColorSwatches';
import { rehypeFileStrip } from '../lib/rehypeFileStrip';
import { rehypeSourceSpans } from '../lib/rehypeSourceSpans';
import { InlineColorSwatch } from './InlineColorSwatch';
import { markdownFileUrl, markdownLinkPath, markdownLinkSession } from '../lib/markdownImage';
import { FileChip, SettledReply } from './FileChip';
import { FileStrip } from './FileStrip';
import { MarkdownImage, MarkdownLinkContent } from './MarkdownImage';
import { SessionChip } from './SessionChip';
import { resolveFileLink, useStore } from '../store';
import { AddToAssets } from './assets/AddToAssets';
import { CopyBlocks } from './CopyBlocks';

const urlTransform = (url: string): string => markdownFileUrl(url) ?? defaultUrlTransform(url);

/** After a link to a picture, a clip or a sound: into the library with it. */
function AddLinked({ file }: { file: string }) {
  const path = assetFileKind(file) && resolveFileLink(useStore.getState(), file)?.resolved;
  return path ? <AddToAssets path={path} /> : null;
}

const remarkPlugins: PluggableList = [remarkGfm];

const highlightPlugin: PluggableList[number] = [
  rehypeHighlight,
  { detect: false, aliases: { typescript: ['tsx', 'mts'], javascript: ['jsx', 'mjs'] } },
];

/**
 * Two plugin sets, because syntax highlighting is the expensive one and it is the
 * one nobody misses for a frame.
 *
 * Measured on a real 5540-event session, which mounts 93 of these at once on a
 * session switch: the whole set costs ~305 ms, ~190 ms of which is
 * rehype-highlight. So the first paint runs without it and an idle callback
 * upgrades the document in place — highlighting only adds `<span>`s inside a
 * `<pre>`, so the upgrade cannot reflow the transcript around it.
 */
const litePlugins: PluggableList = [rehypeFilePaths, rehypeColorSwatches];

const fullPlugins: PluggableList = [highlightPlugin, rehypeFilePaths, rehypeColorSwatches];

/** The same two for a settled reply, whose files stand in a strip at its end. */
const liteStripPlugins: PluggableList = [...litePlugins, rehypeFileStrip, rehypeSourceSpans];
const fullStripPlugins: PluggableList = [...fullPlugins, rehypeFileStrip, rehypeSourceSpans];

/** Only the strip of a reply whose text is not shown (Quick view). */
const filesOnlyPlugins: PluggableList = [
  ...litePlugins,
  rehypeFileStrip,
  () => (tree: { children: { properties?: Record<string, unknown> }[] }) => {
    tree.children = tree.children.filter((node) => node.properties?.dataFiles);
  },
];

/**
 * Whether this document has anything for the highlighter to act on — a fence or an
 * indented block. Without one, deferring would buy a second parse for nothing, so
 * those documents go straight to the full set.
 */
function hasCodeBlock(text: string): boolean {
  return text.includes('```') || /^ {4}\S/m.test(text);
}

/**
 * GitHub Flavored Markdown is on (`remarkGfm`): tables, strikethrough, task lists,
 * footnotes, autolink literals. Tables inherit borders from Mantine's Typography;
 * `index.css` overrides the density (cell padding, font size, shrink-to-fit width).
 *
 * `onLinkClick` lets a host (the documentation reader) route links itself
 * instead of opening the file. Omitted — as every transcript call site does —
 * behaviour is exactly the store's `openFileLink`. Keep it referentially
 * stable: this component is memo'd.
 *
 * An image from the web is never loaded: it renders as a `MarkdownImage` placeholder,
 * because an image fetches on render and this text is written by agents and other
 * people (see lib/markdownImage). A file on the machine is a `FileChip`.
 *
 * `strip` is a settled reply's own name: its files load their small pictures, and its
 * media files stand in a `FileStrip` at its end. `reply` is the whole message it is part of:
 * given, pointing at code, a quote or a table offers to copy it, or that.
 */
export const Markdown = memo(function Markdown({
  text,
  onLinkClick,
  strip,
  reply,
}: {
  text: string;
  onLinkClick?: (href: string) => void;
  strip?: string;
  reply?: string;
}) {
  // Starts true when there is nothing to defer, so those documents render once.
  const [highlighted, setHighlighted] = useState(() => !hasCodeBlock(text));
  useEffect(() => {
    if (highlighted) return;
    // Timeout bound: a transcript that never goes idle (a long streaming turn)
    // must still end up highlighted.
    if (typeof requestIdleCallback !== 'function') {
      const t = setTimeout(() => setHighlighted(true), 200);
      return () => clearTimeout(t);
    }
    const handle = requestIdleCallback(() => setHighlighted(true), { timeout: 2000 });
    return () => cancelIdleCallback(handle);
  }, [highlighted]);

  // One set for as long as it is mounted: a new one is new components, and every chip in the
  // text would be made again with it.
  const components = useMemo<Components>(
    () => ({
      a({ className, children, href, node, ...props }) {
        const filepath = (node?.properties?.dataFilepath as string | undefined) ?? undefined;
        if (String(className ?? '').includes('file-link') && filepath) {
          return (
            <>
              <FileChip file={filepath} onLinkClick={onLinkClick}>
                {children}
              </FileChip>
              {!onLinkClick && <AddLinked file={filepath} />}
            </>
          );
        }
        if (onLinkClick && href && !isExternalHref(href)) {
          return (
            <a
              href="#"
              style={{ cursor: 'pointer' }}
              onClick={(e) => {
                e.preventDefault();
                onLinkClick(href);
              }}
            >
              <MarkdownLinkContent>{children}</MarkdownLinkContent>
            </a>
          );
        }
        // Before the file branch, which would read `/session/<id>` as a path.
        const linkedSession = markdownLinkSession(href);
        if (linkedSession) return <SessionChip sessionId={linkedSession} fallback={children} />;
        // A link to a file opens that file, like a bare path does. Followed
        // as an href it would load that path off this origin and reload the app.
        const linkedFile = onLinkClick ? null : markdownLinkPath(href);
        if (linkedFile) {
          return (
            <>
              <FileChip file={linkedFile}>
                <MarkdownLinkContent>{children}</MarkdownLinkContent>
              </FileChip>
              <AddLinked file={linkedFile} />
            </>
          );
        }
        // An address nothing opens. As a link, a click on it would reload the app.
        if (!href) return <MarkdownLinkContent>{children}</MarkdownLinkContent>;
        // External links open a new tab: in the desktop window an in-place
        // navigation has no way back, and in a browser it costs the user
        // their live session tab. Scoped to external hrefs so `remark-gfm`'s
        // footnote anchors (#user-content-fn-1) stay in-page.
        const external = href ? isExternalHref(href) : false;
        return (
          <a
            href={href}
            {...(external ? { target: '_blank', rel: 'noreferrer noopener' } : {})}
            {...props}
          >
            <MarkdownLinkContent>{children}</MarkdownLinkContent>
          </a>
        );
      },
      img({ src, alt }) {
        return (
          <MarkdownImage
            src={typeof src === 'string' ? src : undefined}
            alt={alt}
            onLinkClick={onLinkClick}
          />
        );
      },
      span({ className, children, node, ...props }) {
        const color = (node?.properties?.dataColor as string | undefined) ?? undefined;
        if (String(className ?? '').includes('color-chip') && color) {
          return <InlineColorSwatch color={color} />;
        }
        return (
          <span className={className} {...props}>
            {children}
          </span>
        );
      },
      // Written by rehypeFileStrip, after everything else.
      div({ children, node, ...props }) {
        const files = node?.properties?.dataFiles;
        if (Array.isArray(files)) return <FileStrip files={files.map(String)} />;
        return <div {...props}>{children}</div>;
      },
      // Wrapper scrolls a too-wide table instead of widening the conversation column.
      table({ children, node, ...props }) {
        return (
          <div className="md-table-wrap">
            <table {...props}>{children}</table>
          </div>
        );
      },
    }),
    [onLinkClick],
  );

  const body = (
    <SettledReply value={strip ?? null}>
      <Typography fz="sm" className="md-body">
        <ReactMarkdown
          remarkPlugins={remarkPlugins}
          urlTransform={urlTransform}
          rehypePlugins={strip ? (highlighted ? fullStripPlugins : liteStripPlugins) : highlighted ? fullPlugins : litePlugins}
          components={components}
        >
          {text}
        </ReactMarkdown>
      </Typography>
    </SettledReply>
  );
  return reply === undefined ? body : <CopyBlocks source={text} reply={reply}>{body}</CopyBlocks>;
});

/** The pictures, clips and sounds a reply shows, without its text. */
export const ReplyFiles = memo(function ReplyFiles({ text, name }: { text: string; name: string }) {
  return (
    <SettledReply value={name}>
      <ReactMarkdown remarkPlugins={remarkPlugins} urlTransform={urlTransform} rehypePlugins={filesOnlyPlugins} components={fileComponents}>
        {text}
      </ReactMarkdown>
    </SettledReply>
  );
});

const fileComponents: Components = {
  div({ node }) {
    const files = node?.properties?.dataFiles;
    return Array.isArray(files) ? <FileStrip files={files.map(String)} /> : null;
  },
};
