// The hand-written pages of the E-účtovník app: both languages exist, link
// to each other and to the privacy policy, stay out of search engines and
// out of the sitemap, and load no scripts.
import { describe, it, expect } from 'vitest';
import { read, exists } from './helpers.js';

const DIR = 'site/e-uctovnik/';
const PAGES = ['index.html', 'privacy.html', 'sk/index.html', 'sk/privacy.html'];

describe('E-účtovník pages', () => {
  it.each(PAGES)('%s is a complete page that search engines skip', (page) => {
    expect(exists(DIR + page)).toBe(true);
    const html = read(DIR + page);
    expect(html).toContain('<meta name="robots" content="noindex">');
    expect(html).toContain(`<html lang="${page.startsWith('sk/') ? 'sk' : 'en'}">`);
    expect(html).not.toMatch(/<script/);
    expect(html).toContain('href="./privacy.html"');
    expect(html).toContain('mailto:welcome@whiteeagles.sk');
  });

  it.each(PAGES)('%s links only to files that exist', (page) => {
    const html = read(DIR + page);
    const base = new URL(DIR + page, 'file:///');
    const hrefs = [...html.matchAll(/(?:href|src)="([^"]+)"/g)].map(m => m[1]).filter(h => !/^(https?:|mailto:|#)/.test(h));
    expect(hrefs.length).toBeGreaterThan(4);
    for (const href of hrefs) {
      let path = new URL(href, base).pathname.slice(1);
      if (path.endsWith('/')) path += 'index.html';
      expect(exists(path), `${page} -> ${href}`).toBe(true);
    }
  });

  it('the privacy policy names both Google permissions and the Google data policy', () => {
    for (const page of ['privacy.html', 'sk/privacy.html']) {
      const html = read(DIR + page);
      expect(html).toContain('Google Drive');
      expect(html).toContain('https://developers.google.com/terms/api-services-user-data-policy');
      expect(html).toContain('https://myaccount.google.com/permissions');
    }
  });

  it('the pages are not in the sitemap', () => {
    expect(read('site/sitemap.xml')).not.toContain('e-uctovnik');
  });
});
