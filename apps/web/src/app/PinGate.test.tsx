import 'fake-indexeddb/auto';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { LockLayers } from './PinGate';

const page = <form><input name="note" defaultValue="Half typed note" /></form>;
const lock = <main>WalletWise is locked</main>;

function render(screen: React.ReactNode, keepPage: boolean) {
  return renderToStaticMarkup(<LockLayers screen={screen} keepPage={keepPage}>{page}</LockLayers>);
}

describe('PIN lock layers', () => {
  it('shows the page normally when unlocked', () => {
    const markup = render(null, true);
    expect(markup).toContain('Half typed note');
    expect(markup).toContain('class="contents"');
    expect(markup).not.toContain('inert');
    expect(markup).not.toContain('WalletWise is locked');
  });

  it('covers an open page instead of replacing it when the wallet locks', () => {
    const markup = render(lock, true);
    expect(markup).toContain('WalletWise is locked');
    expect(markup).toContain('Half typed note');
    const wrapper = markup.match(/^<div[^>]*>/)?.[0];
    expect(wrapper).toContain('class="hidden"');
    expect(wrapper).toContain('inert');
    expect(wrapper).toContain('aria-hidden="true"');
  });

  it('keeps the page in the same position whether locked or not, so React keeps its state', () => {
    const open = render(null, true);
    const locked = render(lock, true);
    const pageOf = (markup: string) => markup.replace(/^<div[^>]*>/, '<div>').replace(/<main>.*<\/main>$/, '');
    expect(pageOf(locked)).toBe(pageOf(open));
    expect(locked.indexOf('Half typed note')).toBeLessThan(locked.indexOf('WalletWise is locked'));
  });

  it('does not render the page behind the lock before it was opened in this session', () => {
    const markup = render(lock, false);
    expect(markup).toBe('<main>WalletWise is locked</main>');
  });
});
