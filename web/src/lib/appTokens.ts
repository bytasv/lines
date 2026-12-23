/**
 * The app's design tokens, handed to the Design pane so a design drawn in Kubi
 * reads as "in the app's palette": every Mantine CSS custom property as currently
 * computed, plus the colour scheme.
 */

export type ColorScheme = 'light' | 'dark';

export interface AppTokens {
  /** `--mantine-*` custom properties and their computed values. */
  vars: Record<string, string>;
  colorScheme: ColorScheme;
}

const TOKEN_PREFIX = '--mantine-';

/**
 * Read the live tokens off the document root. Names come from the computed style
 * where the engine enumerates custom properties, and from the root rules of the
 * app's own stylesheets where it does not; values always come from the computed
 * style, so `var()` references and the scheme-specific overrides are resolved.
 */
export function readAppTokens(): AppTokens {
  const root = document.documentElement;
  const computed = getComputedStyle(root);
  const names = new Set<string>();
  for (let i = 0; i < computed.length; i++) {
    const name = computed.item(i);
    if (name.startsWith(TOKEN_PREFIX)) names.add(name);
  }
  for (const sheet of Array.from(document.styleSheets)) {
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      continue; // cross-origin sheet
    }
    for (const rule of Array.from(rules)) {
      if (!(rule instanceof CSSStyleRule) || !rule.selectorText.includes(':root')) continue;
      for (let i = 0; i < rule.style.length; i++) {
        const name = rule.style.item(i);
        if (name.startsWith(TOKEN_PREFIX)) names.add(name);
      }
    }
  }
  const vars: Record<string, string> = {};
  for (const name of names) {
    const value = computed.getPropertyValue(name).trim();
    if (value) vars[name] = value;
  }
  const colorScheme: ColorScheme = root.getAttribute('data-mantine-color-scheme') === 'light' ? 'light' : 'dark';
  return { vars, colorScheme };
}
