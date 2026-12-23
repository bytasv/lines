import { useEffect, useRef, useState } from 'react';
import { Alert, Box } from '@mantine/core';

/** Sandbox flags for the HTML preview frame. Never add `allow-same-origin`: with
 * `allow-scripts` it lets the page lift its own sandbox and reach the app. */
export const HTML_PREVIEW_SANDBOX = 'allow-scripts allow-popups allow-forms allow-modals';

/** How long the shell gets to say it is ready before the frame counts as blank. */
export const HTML_PREVIEW_READY_MS = 3000;

const FILL = { width: '100%', height: '100%', border: 0, display: 'block' } as const;

/**
 * Agent-written HTML, rendered with its scripts running. The frame loads the
 * static `/html-preview.html` shell, whose own CSP puts it in an opaque-origin
 * sandbox (deploy/docker/web-nginx.conf, desktop/src/main.ts), and the page is
 * handed to it by postMessage, so it never goes through a server. Only the
 * shell's ready message from this frame is answered, and only once. Relative
 * assets and links do not resolve: there is no file URL behind the page. Fills
 * its parent.
 */
export function HtmlFrame({ title, html }: { title: string; html: string }) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [ready, setReady] = useState(false);
  const [stalled, setStalled] = useState(false);

  useEffect(() => {
    let sent = false;
    const onMessage = (event: MessageEvent) => {
      const frame = frameRef.current?.contentWindow;
      if (sent || !frame || event.source !== frame) return;
      if ((event.data as { type?: unknown } | null)?.type !== 'lines-html-preview-ready') return;
      sent = true;
      setReady(true);
      // '*': the shell's origin is opaque, so there is no name to target. The
      // source check above is what pins the message to this frame.
      frame.postMessage({ type: 'lines-html-preview', html }, '*');
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [html]);

  // An old desktop build or web image has no shell route: the SPA fallback is
  // refused as a frame, and nothing ever says it is ready.
  useEffect(() => {
    if (ready) return;
    const timer = setTimeout(() => setStalled(true), HTML_PREVIEW_READY_MS);
    return () => clearTimeout(timer);
  }, [ready]);

  return (
    <Box pos="relative" h="100%">
      <iframe
        ref={frameRef}
        src="/html-preview.html"
        title={title}
        sandbox={HTML_PREVIEW_SANDBOX}
        referrerPolicy="no-referrer"
        style={FILL}
      />
      {stalled && !ready && (
        <Alert color="yellow" m="xs" pos="absolute" top={0} left={0} right={0}>
          Preview unavailable — update Lines or use Raw.
        </Alert>
      )}
    </Box>
  );
}
