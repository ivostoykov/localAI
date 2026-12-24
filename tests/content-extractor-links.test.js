import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ceCode = fs.readFileSync(path.join(__dirname, '../src/jslib/content-extractor.js'), 'utf-8');

function createExtractor(root) {
  const names = ['getDocumentContentFiltered', 'hasVisibleText', 'getARIAContext'];
  const args = [() => root, node => /\S/.test(node.nodeValue), () => ''];
  return new Function(...names, `${ceCode}\nreturn { getEnhancedPageContent, extractEnhancedTextStructure, formatEnhancedPageContent };`)(...args);
}

function pageContent(output) {
  return output.split('=== PAGE CONTENT ===\n\n')[1].split('=== END OF PAGE CONTENT ===')[0];
}

async function extract(html) {
  document.body.innerHTML = `<main>${html}</main>`;
  const root = document.body.cloneNode(true);
  return pageContent(await createExtractor(root).getEnhancedPageContent());
}

const link = async href => extract(`<p><a href="${href}">link</a></p>`);
const resolved = href => new URL(href, document.location.href).href;

describe('inline page extraction link addresses', () => {
  beforeEach(() => { document.head.innerHTML = '<title>Links test</title>'; });

  it('removes utm_ parameters and the known tracking names', async () => {
    const names = [
      'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content',
      'gclid', 'gclsrc', 'dclid', 'gbraid', 'wbraid', 'fbclid', 'msclkid', 'yclid',
      'twclid', 'ttclid', 'igshid', 'mc_cid', 'mc_eid', '_hsenc', '_hsmi', 'mkt_tok',
      'vero_id', 'trk', 'trkInfo', 'lipi', 'eBP', 'at_medium', 'at_campaign',
      'at_campaign_type', 'at_objective', 'at_link_origin', 'at_ptr_name', 'at_ptr_type',
      'at_bbc_team', 'at_format'
    ];
    for (const name of names) {
      expect(await link(`https://example.test/page?${name}=value`)).toBe('[link](https://example.test/page)\n\n');
    }
  });

  it('matches tracking parameter names case-sensitively', async () => {
    expect(await link('https://example.test/page?GCLID=value&utm_source=x'))
      .toBe('[link](https://example.test/page?GCLID=value)\n\n');
  });

  it('removes trackingId and refId only when the decoded value is an opaque 16-byte base64 id', async () => {
    expect(await link('https://example.test/p?trackingId=AAAAAAAAAAAAAAAAAAAAAA==&refId=BBBBBBBBBBBBBBBBBBBBBB=='))
      .toBe('[link](https://example.test/p)\n\n');
    expect(await link('https://example.test/p?trackingId=AAAAAAAAAAAAAAAAAAAAAA%3D%3D'))
      .toBe('[link](https://example.test/p)\n\n');
    expect(await link('https://example.test/p?trackingId=AB123&refId=AB123'))
      .toBe('[link](https://example.test/p?trackingId=AB123&refId=AB123)\n\n');
    expect(await link('https://example.test/p?trackingId=short&refId=%E0%A4%A'))
      .toBe('[link](https://example.test/p?trackingId=short&refId=%E0%A4%A)\n\n');
  });

  it('keeps parameters a page needs', async () => {
    expect(await link('https://example.test/search?utm_source=x&ref=a&source=b&id=7&v=2&q=test&page=3'))
      .toBe('[link](https://example.test/search?ref=a&source=b&id=7&v=2&q=test&page=3)\n\n');
  });

  it('keeps ?id= and ?v= among tracking parameters', async () => {
    expect(await link('https://example.test/watch?v=abc&fbclid=x&id=9&gclid=y'))
      .toBe('[link](https://example.test/watch?v=abc&id=9)\n\n');
  });

  it('keeps order and encoding of remaining parameters', async () => {
    expect(await link('https://example.test/p?utm_source=x&a=hello%20world&flag&b=one+two&empty=&c=1&utm_medium=y'))
      .toBe('[link](https://example.test/p?a=hello%20world&flag&b=one+two&empty=&c=1)\n\n');
  });

  it('returns the address unchanged when nothing is removed', async () => {
    const href = 'https://example.test/p?flag&a=hello%20world&b=one+two&empty=#section';
    expect(await link(href)).toBe(`[link](${resolved(href)})\n\n`);
  });

  it('drops the ? when every parameter is removed', async () => {
    expect(await link('https://example.test/p?utm_source=x&fbclid=y'))
      .toBe('[link](https://example.test/p)\n\n');
  });

  it('keeps a fragment without a text directive', async () => {
    expect(await link('https://example.test/p?utm_source=x#section'))
      .toBe('[link](https://example.test/p#section)\n\n');
  });

  it('removes a text directive fragment', async () => {
    expect(await link('https://example.test/p?utm_source=x#:~:text=hello'))
      .toBe('[link](https://example.test/p)\n\n');
    expect(await link('https://example.test/p?utm_source=x#section:~:text=hello'))
      .toBe('[link](https://example.test/p#section)\n\n');
    expect(await link('https://example.test/p#:~:text=hello'))
      .toBe('[link](https://example.test/p)\n\n');
  });

  it('treats a ? inside the fragment as part of the fragment', async () => {
    expect(await link('https://example.test/p#/route?x=1:~:text=foo'))
      .toBe('[link](https://example.test/p#/route?x=1)\n\n');
    expect(await link('https://example.test/p#/route?utm_source=x'))
      .toBe('[link](https://example.test/p#/route?utm_source=x)\n\n');
    expect(await link('https://example.test/p?utm_source=a#/r?x=1:~:text=foo'))
      .toBe('[link](https://example.test/p#/r?x=1)\n\n');
  });

  it('keeps a bare trailing question mark', async () => {
    expect(await link('https://example.test/p?'))
      .toBe('[link](https://example.test/p?)\n\n');
  });

  it('leaves a signed address untouched', async () => {
    for (const name of ['X-Amz-Signature', 'X-Goog-Signature', 'Signature', 'sig', 'HMAC']) {
      const href = `https://example.test/file?${name}=abc&utm_source=x#section:~:text=hello`;
      expect(await link(href)).toBe(`[link](${resolved(href)})\n\n`);
    }
  });

  it('resolves a relative href', async () => {
    expect(await link('/docs?utm_source=x&utm_medium=y')).toBe(`[link](${resolved('/docs')})\n\n`);
    expect(await link('docs?a=1&utm_source=x')).toBe(`[link](${resolved('docs?a=1')})\n\n`);
  });

  it('leaves mailto: addresses untouched', async () => {
    const href = 'mailto:user@example.test?subject=hello&utm_source=x';
    expect(await link(href)).toBe(`[link](${resolved(href)})\n\n`);
  });

  it('returns the original href when the address cannot be parsed', async () => {
    expect(await extract('<p>Keep <a href="http://[bad">this page</a> and text.</p>'))
      .toBe('Keep [this page](http://[bad) and text.\n\n');
  });
});
