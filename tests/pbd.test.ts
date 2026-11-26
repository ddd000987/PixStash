// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { readPbdPreview } from '../src/content/pbd';

afterEach(() => {
  document.body.innerHTML = '';
});

describe('readPbdPreview', () => {
  it('returns null when wrap is missing', () => {
    expect(readPbdPreview(document)).toBeNull();
  });

  it('returns null when wrap is hidden (display: none)', () => {
    document.body.innerHTML = `
      <div id="previewWorkWrap" style="display: none;">
        <img src="https://i.pximg.net/img-master/img/2026/01/01/00/00/00/123456_p3_master1200.jpg" />
      </div>
    `;
    expect(readPbdPreview(document)).toBeNull();
  });

  it('reads illustId and page from a visible _p3 img', () => {
    document.body.innerHTML = `
      <div id="previewWorkWrap" style="display: block;">
        <img src="https://i.pximg.net/img-master/img/2026/01/01/00/00/00/123456_p3_master1200.jpg" />
      </div>
    `;
    const result = readPbdPreview(document);
    expect(result?.illustId).toBe('123456');
    expect(result?.page).toBe(3);
    expect(result?.pageless).toBe(false);
    expect(result?.wrap).toBe(document.getElementById('previewWorkWrap'));
  });

  it('reads pageless ugoira img as page 0 with pageless true', () => {
    document.body.innerHTML = `
      <div id="previewWorkWrap" style="display: block;">
        <img src="https://i.pximg.net/img-master/img/2026/01/01/00/00/00/987654_master1200.jpg" style="display: none;" />
        <canvas width="500" height="500"></canvas>
      </div>
    `;
    const result = readPbdPreview(document);
    expect(result?.illustId).toBe('987654');
    expect(result?.page).toBe(0);
    expect(result?.pageless).toBe(true);
  });

  it('ignores tip divs and canvas children and uses the last direct-child img', () => {
    document.body.innerHTML = `
      <div id="previewWorkWrap" style="display: block;">
        <div class="tip"><span>1/5</span><img src="https://i.pximg.net/img-master/img/2026/01/01/00/00/00/111_p0_master1200.jpg" /></div>
        <img src="https://i.pximg.net/img-master/img/2026/01/01/00/00/00/222_p1_master1200.jpg" />
        <img src="https://i.pximg.net/img-master/img/2026/01/01/00/00/00/222_p4_master1200.jpg" />
        <canvas></canvas>
      </div>
    `;
    const result = readPbdPreview(document);
    expect(result?.illustId).toBe('222');
    expect(result?.page).toBe(4);
    expect(result?.pageless).toBe(false);
  });

  it('returns null when img src is empty', () => {
    document.body.innerHTML = `
      <div id="previewWorkWrap" style="display: block;">
        <img src="" />
      </div>
    `;
    expect(readPbdPreview(document)).toBeNull();
  });
});
