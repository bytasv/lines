import type { ComponentProps } from 'react';
import { BrandMark as AppBrandMark } from '../../web/src/components/BrandMark';

export * from '../../web/src/components/BrandMark';

// Islands build as development, where the mark wears an orange ring and a tooltip that tell a local
// build from the hosted app. A design shows what people get: the same mark without either.
export function BrandMark(props: ComponentProps<typeof AppBrandMark>) {
  return (
    <div className="kubi-brand-mark" style={{ display: 'contents' }}>
      <style>{'.kubi-brand-mark > * { outline: none !important; pointer-events: none; }'}</style>
      <AppBrandMark {...props} />
    </div>
  );
}
