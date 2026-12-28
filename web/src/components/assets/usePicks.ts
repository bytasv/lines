import { useMemo, type KeyboardEvent, type MouseEvent, type RefObject } from 'react';
import type { AssetInfo } from '@lines/shared';
import { meets, picksAfter, type Picks } from '../../lib/assets';
import { useGenStore } from '../../lib/gen';

const NONE: Picks = { ids: [], from: null };
/** Movement before a press on empty space draws a box. */
const DRAW_PX = 4;
/** This near its upper or lower end, what scrolls comes along. */
const EDGE_PX = 28;

/**
 * Draws a box over what scrolls in `view`, from a press on empty space until it is let go,
 * and tells which assets it meets as it grows. `end` hears whether there was one at all.
 */
function drawBox(view: HTMLElement, press: { clientX: number; clientY: number }, tell: (ids: string[]) => void, end: (drawn: boolean) => void): void {
  const seen = view.getBoundingClientRect();
  const { scrollWidth, scrollHeight } = view;
  // Where something is in all of it, however far that is scrolled.
  const at = (x: number, y: number) => ({
    x: Math.min(scrollWidth, Math.max(0, x - seen.left + view.scrollLeft)),
    y: Math.min(scrollHeight, Math.max(0, y - seen.top + view.scrollTop)),
  });
  const from = at(press.clientX, press.clientY);
  const places = [...view.querySelectorAll<HTMLElement>('[data-asset]')].map((el) => {
    const { left, top, width, height } = el.getBoundingClientRect();
    const { x, y } = at(left, top);
    return { id: el.dataset.asset!, left: x, top: y, right: x + width, bottom: y + height };
  });
  const el = document.createElement('div');
  el.className = 'lines-gen-box';
  let last = press;
  let drawn = false;
  let frame = 0;
  const draw = () => {
    const past = Math.min(0, last.clientY - seen.top - EDGE_PX) + Math.max(0, last.clientY - seen.bottom + EDGE_PX);
    view.scrollTop += Math.max(-20, Math.min(20, past / 2));
    const to = at(last.clientX, last.clientY);
    const box = { left: Math.min(from.x, to.x), top: Math.min(from.y, to.y), right: Math.max(from.x, to.x), bottom: Math.max(from.y, to.y) };
    Object.assign(el.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.right - box.left}px`, height: `${box.bottom - box.top}px` });
    tell(places.filter((p) => meets(p, box)).map((p) => p.id));
    frame = requestAnimationFrame(draw);
  };
  const move = (e: globalThis.MouseEvent) => {
    // Let go of outside the window.
    if (!e.buttons) return up();
    last = e;
    if (drawn || Math.hypot(e.clientX - press.clientX, e.clientY - press.clientY) < DRAW_PX) return;
    drawn = true;
    view.append(el);
    view.dataset.boxing = '';
    draw();
  };
  const up = () => {
    window.removeEventListener('mousemove', move);
    window.removeEventListener('mouseup', up);
    cancelAnimationFrame(frame);
    el.remove();
    delete view.dataset.boxing;
    end(drawn);
  };
  window.addEventListener('mousemove', move);
  window.addEventListener('mouseup', up);
}

/**
 * Picks several assets, as files are picked anywhere: ⌘-click, Shift-click, ⌘A, or a box
 * drawn from empty space. `view` is what scrolls, with the assets in it as `[data-asset]`,
 * and `lit` the one that is open. Only one place has something picked at a time.
 */
export function usePicks(at: string, view: RefObject<HTMLDivElement | null>, lit: string | null = null) {
  const picks = useGenStore((s) => (s.picked?.at === at ? s.picked : NONE));
  const assets = useGenStore((s) => s.assets);
  const byId = useMemo(() => new Map(assets.map((a) => [a.id, a])), [assets]);
  const picked = useMemo(() => picks.ids.flatMap((id) => byId.get(id) ?? []), [picks, byId]);
  const on = useMemo(() => new Set(picks.ids), [picks]);
  const now = (): Picks => {
    const { picked: s } = useGenStore.getState();
    return s?.at === at ? s : NONE;
  };
  const set = ({ ids, from }: Picks) => useGenStore.setState({ picked: { at, ids, from } });
  const shown = () => [...view.current!.querySelectorAll<HTMLElement>('[data-asset]')].map((el) => el.dataset.asset!);
  const add = (id: string, shift: boolean, cmd: boolean) => set(picksAfter(now(), id, shown(), { shift, cmd }, lit));
  const clear = () => set(NONE);

  return {
    picked,
    has: (id: string) => on.has(id),
    clear,
    /** Its check, for a pointer without keys. */
    toggle: (id: string, e: MouseEvent) => add(id, e.shiftKey, true),
    /** A click on an asset: whether it was to pick it, rather than to open it. */
    click: (id: string, e: MouseEvent): boolean => {
      const [cmd, shift] = [e.metaKey || e.ctrlKey, e.shiftKey];
      if (cmd || shift) add(id, shift, cmd);
      else set({ ids: [], from: id });
      return cmd || shift;
    },
    /** What a right click on an asset is about: all that is picked where it is one of them, else that one alone. */
    under: (id: string): AssetInfo[] => {
      if (on.has(id) && picked.length > 1) return picked;
      set({ ids: [], from: id });
      return [byId.get(id) ?? []].flat();
    },
    all: () => set({ ids: shown(), from: null }),
    /** For all of the place, its header too. */
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
      const target = e.target as HTMLElement;
      // Not for what is typed, nor for a menu over it.
      if (/^(INPUT|TEXTAREA)$/.test(target.tagName) || !e.currentTarget.contains(target)) return;
      if (e.key === 'Escape' && picked.length) clear();
      else if (e.key.toLowerCase() === 'a' && (e.metaKey || e.ctrlKey) && !e.shiftKey) set({ ids: shown(), from: null });
      else return;
      e.preventDefault();
      e.stopPropagation();
    },
    /** For what scrolls. A mouse's event: after a drag, Safari has no pointerdown for the next press. */
    onMouseDown: (e: MouseEvent<HTMLElement>) => {
      const [el, target] = [view.current!, e.target as HTMLElement];
      if (e.button !== 0 || !el.contains(target) || target.closest('[data-asset], button, input, [role=button]')) return;
      // Its scrollbar.
      if (e.clientX > el.getBoundingClientRect().left + el.clientWidth) return;
      const keep = e.metaKey || e.ctrlKey || e.shiftKey ? now().ids : [];
      let told: string | null = null;
      drawBox(
        el,
        { clientX: e.clientX, clientY: e.clientY },
        (met) => {
          if (told === (told = met.join(' '))) return;
          set({ ids: [...new Set([...keep, ...met])], from: met[0] ?? null });
        },
        (drawn) => !drawn && !keep.length && clear(),
      );
    },
  };
}
