import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const source = readFileSync(new URL('../public/widget.js', import.meta.url), 'utf8');
const key = 'web_' + 'a'.repeat(32);

function host(dataKey = key, narrow = false) {
  const frames: any[] = [];
  const listeners: Record<string, (event?: unknown) => void> = {};
  const window = {
    location: { href: 'https://site.example/page' },
    matchMedia: () => ({ matches: narrow }),
    addEventListener: (type: string, listener: () => void) => (listeners[type] = listener),
  };
  const document = {
    currentScript: { src: 'https://app.example/widget.js', getAttribute: () => dataKey },
    createElement: () => ({ style: { cssText: '', height: '' }, contentWindow: {} }),
    body: { appendChild: (frame: unknown) => frames.push(frame) },
  };
  const load = () => new Function('window', 'document', source)(window, document);
  load();
  return { frames, listeners, load };
}

it('loads once and only with a valid key', () => {
  expect(host('web_nope').frames).toHaveLength(0);
  const page = host();
  page.load();
  expect(page.frames).toHaveLength(1);
  expect(page.frames[0].src).toBe('https://app.example/widget/' + key);
  expect(page.frames[0].style.cssText).toContain('visibility:hidden');
});

it('rejects messages from another window or origin', () => {
  const { frames, listeners } = host();
  const [frame] = frames;
  const data = { source: 'assistant-widget', type: 'ready' };
  listeners.message({ source: {}, origin: 'https://app.example', data });
  listeners.message({ source: frame.contentWindow, origin: 'https://evil.example', data });
  listeners.message({ source: frame.contentWindow, origin: 'https://app.example', data: null });
  expect(frame.style.cssText).toContain('visibility:hidden');
  listeners.message({ source: frame.contentWindow, origin: 'https://app.example', data });
  expect(frame.style.cssText).toContain('visibility:visible');
  expect(frame.style.cssText).toContain('width:64px');
});

it('opens as a panel, or full screen on a small viewport', () => {
  for (const narrow of [false, true]) {
    const { frames, listeners } = host(key, narrow);
    const send = (type: string) =>
      listeners.message({
        source: frames[0].contentWindow,
        origin: 'https://app.example',
        data: { source: 'assistant-widget', type },
      });
    send('open');
    expect(frames[0].style.cssText).toContain(narrow ? 'width:100%' : 'width:380px');
    send('close');
    expect(frames[0].style.cssText).toContain('width:64px');
  }
});
