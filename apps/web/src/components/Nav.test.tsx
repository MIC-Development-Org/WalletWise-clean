import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { MobileTabBar } from './Nav';
import { SidebarView } from './layout/sidebar';

function mobile(count?: number) {
  return renderToStaticMarkup(
    <MemoryRouter>
      <MobileTabBar active="more" reviewCount={count} onAdd={() => {}} />
    </MemoryRouter>,
  );
}

function desktop(count: number, open: boolean) {
  return renderToStaticMarkup(
    <MemoryRouter>
      <SidebarView open={open} active="review" reviewCount={count} name="Fixture" onAdd={() => {}} />
    </MemoryRouter>,
  );
}

describe('pending review navigation indicators', () => {
  it('adds the count and accessible name only to the existing mobile More tab', () => {
    const markup = mobile(2);
    const more = markup.match(/<a[^>]*href="\/app\/more"[^>]*>[\s\S]*?<\/a>/)?.[0];
    expect(more).toContain('aria-current="page"');
    expect(more).toContain('2 pending transaction reviews');
    expect(more).toContain('>2</span>');
    expect(markup.match(/pending transaction reviews/g)).toHaveLength(1);
    expect(markup.match(/<a /g)).toHaveLength(4);
    expect(markup).not.toContain('href="/app/review"');
  });

  it('uses the same singular count in mobile and both desktop sidebar states', () => {
    for (const markup of [mobile(1), desktop(1, true), desktop(1, false)]) {
      expect(markup).toContain('1 pending transaction review</span>');
      expect(markup).toContain('>1</span>');
    }
  });

  it('omits the badge for an empty queue or the marketing preview without a count', () => {
    for (const markup of [mobile(0), mobile(), desktop(0, true), desktop(0, false)]) {
      expect(markup).not.toContain('pending transaction review');
    }
  });
});
