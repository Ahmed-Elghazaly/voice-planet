/** Tiny DOM helpers. */

export function $(selector: string, root: ParentNode = document): HTMLElement {
  const el = root.querySelector<HTMLElement>(selector);
  if (!el) throw new Error(`missing element ${selector}`);
  return el;
}

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<Record<string, string>> = {},
  ...children: Array<Node | string>
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined) continue;
    if (key === 'class') el.className = value;
    else if (key === 'text') el.textContent = value;
    else el.setAttribute(key, value);
  }
  for (const child of children) el.append(child);
  return el;
}

interface HostDownloads {
  save(request: { filename: string; data: Blob }): Promise<unknown>;
}
interface HostRuntime {
  use(name: string): Promise<unknown>;
}

/**
 * Save a blob as a download. Inside a Claude artifact, downloads go through
 * the host's `downloads` capability (the frame can't start one itself);
 * elsewhere, through an ordinary link. Resolves false if the viewer declined.
 */
export async function download(blob: Blob, filename: string): Promise<boolean> {
  const runtime = (window as Window & { claude?: HostRuntime }).claude;
  if (runtime && typeof runtime.use === 'function') {
    const host = (await runtime.use('downloads')) as HostDownloads | null;
    if (host) {
      try {
        await host.save({ filename, data: blob });
        return true;
      } catch (error) {
        if ((error as { code?: string }).code === 'declined') return false;
        throw error instanceof Error ? error : new Error(String((error as { message?: string }).message));
      }
    }
  }
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: filename });
  a.style.display = 'none';
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 30_000);
  return true;
}

/** True when keyboard shortcuts should be ignored (the user is typing). */
export function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
}
