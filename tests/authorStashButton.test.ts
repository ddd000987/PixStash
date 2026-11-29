// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import {
  createAuthorStashButton,
  followButtonUserId,
} from '../src/content/authorStashButton';

afterEach(() => {
  document.body.innerHTML = '';
});

const USER_HEADER = `
  <div id="row">
    <button id="follow" data-click-label="follow"
      class="charcoal-button gtm-profile-follow-button-follow">Follow</button>
    <div id="share"></div>
  </div>`;

// While following, the header's button loses its gtm class.
const FOLLOWED_USER_HEADER = `
  <div id="row">
    <button id="follow" data-click-label="follow" data-gtm-user-id="11"
      class="charcoal-button">Following</button>
    <div id="share"></div>
  </div>
  <ul id="recommended">
    <li><a href="/users/8">A</a>
      <button id="f8" data-click-label="follow" data-gtm-user-id="8">Follow</button></li>
  </ul>`;

const ARTWORK_AUTHOR = `
  <main>
    <div id="author">
      <h2><a href="/users/7"><img /></a><a href="/users/7">Name</a></h2>
      <button id="follow" data-click-label="follow" class="charcoal-button">Follow</button>
      <a href="/users/7/artworks">See all</a>
    </div>
    <ul id="recommended">
      <li><a href="/users/8">A</a><button id="f8" data-click-label="follow">Follow</button></li>
      <li><a href="/users/9">B</a><button id="f9" data-click-label="follow">Follow</button></li>
    </ul>
  </main>`;

function flush() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function setup(html: string, pathname: string, stashed = false) {
  document.body.innerHTML = html;
  const clicks: { userId: string; stashed: boolean; withPicker: boolean }[] = [];
  const radials: string[] = [];
  const asked: string[] = [];
  const ctrl = createAuthorStashButton({
    isStashed: async (userId) => {
      asked.push(userId);
      return stashed;
    },
    onClick: (userId, click) =>
      clicks.push({ userId, stashed: click.stashed, withPicker: click.withPicker }),
    onRadial: (userId) => ({
      open: () => radials.push(userId),
      move: () => {},
      release: () => {},
      cancel: () => {},
    }),
    getPathname: () => pathname,
  });
  ctrl.setEnabled(true);
  const hosts = () =>
    Array.from(document.querySelectorAll('[data-pixstash-author-button]'));
  return { ctrl, clicks, radials, asked, hosts };
}

describe('followButtonUserId', () => {
  it('uses the page for the user page header', () => {
    document.body.innerHTML = USER_HEADER;
    const follow = document.getElementById('follow')!;
    expect(followButtonUserId(follow, '/users/11/illustrations')).toBe('11');
  });

  it('uses the only user linked from the row on artwork pages', () => {
    document.body.innerHTML = ARTWORK_AUTHOR;
    const follow = document.getElementById('follow')!;
    expect(followButtonUserId(follow, '/artworks/5')).toBe('7');
  });

  it('prefers the user id Pixiv put on the button', () => {
    document.body.innerHTML = `
      <div><a href="/users/1">A</a><a href="/users/2">B</a>
        <button id="b" data-click-label="follow" data-gtm-user-id="3"></button></div>`;
    expect(followButtonUserId(document.getElementById('b')!, '/artworks/5')).toBe('3');
  });

  it('gives up when several users are linked around the button', () => {
    document.body.innerHTML = `
      <div><div><a href="/users/1">A</a><a href="/users/2">B</a>
        <span><button id="b" data-click-label="follow"></button></span></div></div>`;
    expect(followButtonUserId(document.getElementById('b')!, '/artworks/5')).toBeNull();
  });
});

describe('createAuthorStashButton', () => {
  it('sits right after the follow button on a user page', () => {
    const { ctrl, hosts } = setup(USER_HEADER, '/users/11/artworks');
    expect(hosts()).toHaveLength(1);
    expect(document.getElementById('follow')!.nextElementSibling).toBe(hosts()[0]);
    ctrl.dispose();
    expect(hosts()).toHaveLength(0);
  });

  it('sits after the header follow button of a followed user', async () => {
    const { ctrl, asked, hosts } = setup(FOLLOWED_USER_HEADER, '/users/11');
    await flush();
    expect(hosts()).toHaveLength(1);
    expect(document.getElementById('follow')!.nextElementSibling).toBe(hosts()[0]);
    expect(asked).toEqual(['11']);
    ctrl.dispose();
  });

  it('sits at the end of the avatar row in the artwork sidebar', async () => {
    const { ctrl, hosts } = setup(
      `${ARTWORK_AUTHOR}
      <aside><section>
        <h2 id="side-row"><div><a href="/users/7"><img /></a><a href="/users/7">Name</a></div></h2>
        <div><button id="side-follow" data-click-label="follow">Follow</button></div>
      </section></aside>`,
      '/artworks/5',
    );
    await flush();
    expect(hosts()).toHaveLength(2);
    const side = hosts().find((h) => h.closest('aside')) as HTMLElement;
    expect(document.getElementById('side-row')!.lastElementChild).toBe(side);
    expect(side.style.marginLeft).toBe('auto');
    expect(document.getElementById('follow')!.nextElementSibling).toBe(
      hosts().find((h) => h.closest('main')),
    );
    ctrl.dispose();
  });

  it('takes the follow button height', async () => {
    const { ctrl, hosts } = setup(ARTWORK_AUTHOR, '/artworks/5');
    expect(hosts()).toHaveLength(1);
    document.getElementById('follow')!.getBoundingClientRect = () =>
      ({ height: 32 }) as DOMRect;
    ctrl.refresh();
    const host = hosts()[0] as HTMLElement;
    expect(host.style.getPropertyValue('--pixstash-follow-height')).toBe('32px');
    ctrl.dispose();
  });

  it('sits after the author follow button on an artwork page', async () => {
    const { ctrl, asked, hosts } = setup(ARTWORK_AUTHOR, '/artworks/5');
    await flush();
    expect(hosts()).toHaveLength(1);
    expect(document.getElementById('follow')!.nextElementSibling).toBe(hosts()[0]);
    expect(asked).toEqual(['7']);
    ctrl.dispose();
  });

  it('is not shown on other pages', () => {
    const { ctrl, hosts } = setup(ARTWORK_AUTHOR, '/discovery');
    expect(hosts()).toHaveLength(0);
    ctrl.dispose();
  });

  it('is not shown without a follow button', () => {
    const { ctrl, hosts } = setup('<div id="row"></div>', '/users/11');
    expect(hosts()).toHaveLength(0);
    ctrl.dispose();
  });

  it('reports the stashed state on click, opens radial on drag, and leaves right-click alone', async () => {
    const { ctrl, clicks, radials, asked, hosts } = setup(USER_HEADER, '/en/users/42', true);
    await flush();
    expect(asked).toEqual(['42']);
    hosts()[0]!.dispatchEvent(new MouseEvent('click', { shiftKey: true }));
    expect(clicks).toEqual([{ userId: '42', stashed: true, withPicker: true }]);

    const contextmenu = new MouseEvent('contextmenu', { cancelable: true });
    hosts()[0]!.dispatchEvent(contextmenu);
    expect(radials).toEqual([]);
    expect(contextmenu.defaultPrevented).toBe(false);

    const down = new MouseEvent('pointerdown', {
      bubbles: true,
      cancelable: true,
      button: 0,
      clientX: 10,
      clientY: 10,
    });
    Object.defineProperty(down, 'pointerId', { value: 1 });
    hosts()[0]!.dispatchEvent(down);
    const move = new MouseEvent('pointermove', {
      bubbles: true,
      cancelable: true,
      clientX: 30,
      clientY: 10,
    });
    Object.defineProperty(move, 'pointerId', { value: 1 });
    hosts()[0]!.dispatchEvent(move);
    expect(radials).toEqual(['42']);
    ctrl.dispose();
  });

  it('reloads the state when its author changes in the library', async () => {
    const { ctrl, asked } = setup(USER_HEADER, '/users/42');
    await flush();
    ctrl.handleDbChanged({ type: 'dbChanged', keys: ['work:1'] });
    ctrl.handleDbChanged({ type: 'dbChanged', keys: ['user:42'] });
    await flush();
    expect(asked).toEqual(['42', '42']);
    ctrl.dispose();
  });
});
