// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import {
  createLibraryButton,
  PBD_BUTTON_CONTAINER_ID,
  type LibraryButtonController,
} from '../src/content/libraryButton';

const HOST_SELECTOR = '[data-pixstash-library-button]';

let controller: LibraryButtonController | null = null;

afterEach(() => {
  controller?.dispose();
  controller = null;
  document.body.innerHTML = '';
});

function addPbdColumn(): HTMLDivElement {
  const column = document.createElement('div');
  column.id = PBD_BUTTON_CONTAINER_ID;
  document.body.appendChild(column);
  return column;
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('createLibraryButton', () => {
  it('adds nothing until enabled', () => {
    controller = createLibraryButton(document);
    expect(document.querySelector(HOST_SELECTOR)).toBeNull();
  });

  it('floats on its own without PBD', () => {
    controller = createLibraryButton(document);
    controller.setEnabled(true);
    const host = document.querySelector<HTMLElement>(HOST_SELECTOR);
    expect(host?.parentElement).toBe(document.body);
    expect(host?.style.position).toBe('fixed');
  });

  it('joins the end of the PBD column when it exists', () => {
    const column = addPbdColumn();
    controller = createLibraryButton(document);
    controller.setEnabled(true);
    const host = document.querySelector<HTMLElement>(HOST_SELECTOR);
    expect(host?.parentElement).toBe(column);
    expect(host?.style.order).toBe('2147483647');
  });

  it('moves into the PBD column when PBD loads later, and back out', async () => {
    controller = createLibraryButton(document);
    controller.setEnabled(true);
    const column = addPbdColumn();
    await flush();
    const host = document.querySelector<HTMLElement>(HOST_SELECTOR);
    expect(host?.parentElement).toBe(column);

    column.remove();
    await flush();
    expect(host?.parentElement).toBe(document.body);
  });

  it('removes the button when disabled', () => {
    controller = createLibraryButton(document);
    controller.setEnabled(true);
    controller.setEnabled(false);
    expect(document.querySelector(HOST_SELECTOR)).toBeNull();
  });
});
