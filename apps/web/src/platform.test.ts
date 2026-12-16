import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PAGES } from './site/seo';

/**
 * Checks the files that make WalletWise install and behave on iPhone, Mac, Windows and Android.
 * They are plain files, so a typo breaks an install without any other test noticing.
 */
const at = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const web = (file: string) => at(`../${file}`);
const text = (path: string) => readFileSync(path, 'utf8');

function pngSize(path: string): [number, number] {
  const b = readFileSync(path);
  expect(b.subarray(1, 4).toString()).toBe('PNG');
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
}

describe('sitemap and robots', () => {
  const xml = text(web('public/sitemap.xml'));
  const entries = [...xml.matchAll(/<url>(.*?)<\/url>/g)].map((m) => m[1]!);

  it('lists clean absolute addresses with a change frequency and a priority', () => {
    expect(entries.length).toBeGreaterThan(0);
    for (const e of entries) {
      const loc = /<loc>([^<]*)<\/loc>/.exec(e)?.[1] ?? '';
      expect(loc, e).toMatch(/^https:\/\/[^\s<>]+$/);
      expect(/<changefreq>(always|hourly|daily|weekly|monthly|yearly|never)<\/changefreq>/.test(e), e).toBe(true);
      const priority = Number(/<priority>([^<]*)<\/priority>/.exec(e)?.[1]);
      expect(priority).toBeGreaterThanOrEqual(0);
      expect(priority).toBeLessThanOrEqual(1);
    }
  });

  it('has every public page once and nothing else', () => {
    const paths = entries.map((e) => new URL(/<loc>([^<]*)<\/loc>/.exec(e)![1]!).pathname);
    const expected = Object.values(PAGES).filter((p) => !('noindex' in p && p.noindex)).map((p) => p.path);
    expect([...paths].sort()).toEqual([...expected].sort());
    expect(new Set(paths).size).toBe(paths.length);
  });

  it('points robots.txt at the sitemap and keeps the app out of search', () => {
    const robots = text(web('public/robots.txt'));
    expect(robots).toMatch(/^Sitemap: https:\/\/\S+\/sitemap\.xml$/m);
    expect(robots).toMatch(/^Disallow: \/app$/m);
  });
});

describe('install icons', () => {
  it.each([
    ['public/icon-192.png', 192],
    ['public/icon-512.png', 512],
    ['public/icon-maskable-512.png', 512],
    ['public/apple-touch-icon.png', 180],
  ])('%s is %i px square', (file, size) => {
    expect(pngSize(web(file))).toEqual([size, size]);
  });

  it('gives iPhone a dedicated icon and the standalone app settings', () => {
    const html = text(web('index.html'));
    expect(html).toContain('rel="apple-touch-icon" href="/apple-touch-icon.png"');
    expect(html).toContain('name="apple-mobile-web-app-capable" content="yes"');
    expect(html).toContain('name="apple-mobile-web-app-title" content="WalletWise"');
    expect(html).toContain('viewport-fit=cover');
    expect(html).toContain('name="format-detection" content="telephone=no"');
  });
});

describe('Android app', () => {
  const res = at('../../android/android/app/src/main/res');
  const manifest = text(at('../../android/android/app/src/main/AndroidManifest.xml'));

  it('is called WalletWise everywhere a person can see the name', () => {
    expect(text(`${res}/values/strings.xml`)).toMatch(/<string name="app_name">WalletWise<\/string>/);
    expect(text(`${res}/values/strings.xml`)).toMatch(/<string name="title_activity_main">WalletWise<\/string>/);
    expect(JSON.parse(text(at('../../android/capacitor.config.json'))).appName).toBe('WalletWise');
  });

  it('does not let Android back up the phone storage, which can hold queued bank messages', () => {
    expect(manifest).toContain('android:allowBackup="false"');
  });

  it('has branded launcher icons and splash screens at every density', () => {
    for (const d of ['mdpi', 'hdpi', 'xhdpi', 'xxhdpi', 'xxxhdpi']) {
      for (const f of ['ic_launcher.png', 'ic_launcher_round.png', 'ic_launcher_foreground.png']) {
        expect(existsSync(`${res}/mipmap-${d}/${f}`), `${d}/${f}`).toBe(true);
      }
    }
    expect(text(`${res}/values/ic_launcher_background.xml`)).toContain('#0A0B09');
    expect(pngSize(`${res}/mipmap-xxxhdpi/ic_launcher_foreground.png`)).toEqual([432, 432]);
    expect(pngSize(`${res}/drawable-port-xxhdpi/splash.png`)).toEqual([960, 1600]);
    expect(pngSize(`${res}/drawable-land-xxxhdpi/splash.png`)).toEqual([1920, 1280]);
  });

  it('listens for bank messages through a protected receiver', () => {
    expect(manifest).toContain('android.permission.RECEIVE_SMS');
    expect(manifest).toMatch(/SmsReceiver[\s\S]*android:permission="android.permission.BROADCAST_SMS"/);
  });
});
