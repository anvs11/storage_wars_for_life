import { translateText } from './content';
import type { Locale } from './settings';

const attributes = ['aria-label', 'aria-description', 'aria-valuetext', 'title', 'alt', 'placeholder'];

// The engine and the existing renderers produce canonical Russian strings. Keep their source
// alongside each live DOM value so changing language preserves dialogs, selections and focus.
export function localizeDisplay(body: HTMLElement, current: () => Locale) {
  const sources = new WeakMap<Node, Map<string, { source: string; rendered: string }>>();
  function value(node: Node, field: string, raw: string) {
    let fields = sources.get(node);
    if (!fields) sources.set(node, fields = new Map());
    const previous = fields.get(field);
    const source = raw === previous?.rendered ? previous.source : raw;
    const rendered = translateText(source, current());
    fields.set(field, { source, rendered });
    return rendered;
  }
  function visit(node: Node) {
    if (node instanceof Text) {
      const rendered = value(node, '', node.data);
      if (rendered !== node.data) node.data = rendered;
    } else if (node instanceof HTMLElement && !node.closest('[data-language-control], script, style, textarea, [contenteditable=true]')) {
      for (const attr of attributes) {
        const raw = node.getAttribute(attr);
        if (raw === null) continue;
        const translated = value(node, attr, raw);
        if (translated !== raw) node.setAttribute(attr, translated);
      }
      node.childNodes.forEach(visit);
    }
  }
  const observer = new MutationObserver(records => {
    for (const record of records) {
      if (!record.target.isConnected || record.target.parentElement?.closest('[data-language-control], textarea, [contenteditable=true]')) continue;
      if (record.type === 'childList') record.addedNodes.forEach(visit);
      else visit(record.target);
    }
  });
  observer.observe(body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: attributes });
  return () => visit(body);
}
