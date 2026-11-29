import { t } from '../i18n';
import { sendRequest } from '../messages';
import { UNSORTED_FOLDER_ID, type Category, type Folder } from '../types';
import { applyOverlayTheme, OVERLAY_THEME_CSS } from './theme';

/** One thing the picker can stash, e.g. a page or the whole work. */
export interface PickerTarget {
  /** Short name shown in the target switch. */
  name: string;
  /** Header text while this target is chosen. */
  label: string;
  initialFolderIds: string[];
  /** Already stashed: the picker offers to remove it. */
  exists: boolean;
}

export interface PickerOptions {
  anchor: DOMRect | null;
  /** With more than one, a switch at the top chooses between them. */
  targets: PickerTarget[];
  initialTarget?: number;
  /** When set, show only that category's folders (null = No category). */
  categoryFilter?: string | null;
}

export interface PickerResult {
  /** Index into `targets`. */
  targetIndex: number;
  folderIds: string[];
  /** The user chose to remove the target instead. */
  unstash?: boolean;
}

export interface PickerFolderItem {
  id: string;
  name: string;
  categoryId: string | null;
}

export interface PickerFolderGroup {
  categoryId: string | null;
  categoryName: string | null;
  folders: PickerFolderItem[];
}

export function toggleFolderSelection(
  checked: Set<string>,
  folderId: string,
): void {
  if (checked.has(folderId)) {
    checked.delete(folderId);
    return;
  }
  if (folderId === UNSORTED_FOLDER_ID) {
    checked.clear();
    checked.add(UNSORTED_FOLDER_ID);
  } else {
    checked.delete(UNSORTED_FOLDER_ID);
    checked.add(folderId);
  }
}

export function groupFolders(
  folders: Folder[],
  categories: Category[],
  query: string,
  unsortedLabel: string,
  categoryFilter?: string | null,
): PickerFolderGroup[] {
  const needle = query.trim().toLowerCase();
  const sortedCategories = [...categories].sort((a, b) => a.order - b.order);
  const categoryIds = new Set(sortedCategories.map((c) => c.id));

  const displayName = (folder: Folder): string =>
    folder.id === UNSORTED_FOLDER_ID && folder.name === ''
      ? unsortedLabel
      : folder.name;

  const matches = (name: string): boolean =>
    needle.length === 0 || name.toLowerCase().includes(needle);

  const groups: PickerFolderGroup[] = [];

  if (categoryFilter !== null) {
    for (const cat of sortedCategories) {
      if (categoryFilter !== undefined && cat.id !== categoryFilter) continue;
      const items = folders
        .filter((f) => f.categoryId === cat.id)
        .sort((a, b) => a.order - b.order)
        .map((f) => ({
          id: f.id,
          name: displayName(f),
          categoryId: f.categoryId,
        }))
        .filter((item) => matches(item.name));

      if (items.length > 0) {
        groups.push({
          categoryId: cat.id,
          categoryName: cat.name,
          folders: items,
        });
      }
    }
  }

  if (categoryFilter === undefined || categoryFilter === null) {
    const uncategorized = folders
      .filter((f) => f.categoryId === null || !categoryIds.has(f.categoryId))
      .sort((a, b) => {
        if (a.id === UNSORTED_FOLDER_ID && b.id !== UNSORTED_FOLDER_ID)
          return -1;
        if (b.id === UNSORTED_FOLDER_ID && a.id !== UNSORTED_FOLDER_ID)
          return 1;
        return a.order - b.order;
      })
      .map((f) => ({
        id: f.id,
        name: displayName(f),
        categoryId: null,
      }))
      .filter((item) => matches(item.name));

    if (uncategorized.length > 0) {
      groups.push({
        categoryId: null,
        categoryName: null,
        folders: uncategorized,
      });
    }
  }

  return groups;
}

const PICKER_WIDTH = 320;
const VIEWPORT_MARGIN = 8;
const SVG_NS = 'http://www.w3.org/2000/svg';

const PICKER_STYLES = `
:host {
  all: initial;
  position: fixed;
  z-index: 2147483647;
  font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto,
    "Noto Sans TC", "Microsoft JhengHei", sans-serif;
}

${OVERLAY_THEME_CSS}

* {
  box-sizing: border-box;
}

.panel {
  width: ${PICKER_WIDTH}px;
  max-width: calc(100vw - ${VIEWPORT_MARGIN * 2}px);
  max-height: min(70vh, 560px);
  display: flex;
  flex-direction: column;
  background: var(--surface);
  color: var(--text);
  border: 1px solid var(--border);
  border-radius: 16px;
  box-shadow: var(--panel-shadow);
  overflow: hidden;
  font-size: 13px;
  line-height: 1.4;
  transform-origin: top left;
  animation: panel-in 160ms cubic-bezier(0.2, 0.8, 0.2, 1);
}

.header {
  padding: 14px 16px 4px;
  font-weight: 600;
  font-size: 14px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.targets {
  display: flex;
  gap: 2px;
  margin: 8px 12px 0;
  padding: 3px;
  border-radius: 999px;
  background: var(--fill);
}

.target {
  flex: 1 1 0;
  min-width: 0;
  cursor: pointer;
  padding: 5px 10px;
  border-radius: 999px;
  border: none;
  background: transparent;
  color: var(--text-2);
  font: inherit;
  font-size: 12px;
  font-weight: 500;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.target:hover {
  color: var(--text);
}

.target[aria-checked='true'] {
  background: var(--surface);
  color: var(--text);
  font-weight: 600;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.12);
}

.search-wrap {
  position: relative;
  padding: 10px 12px 6px;
}

.search-icon {
  position: absolute;
  left: 24px;
  top: 50%;
  margin-top: 2px;
  width: 15px;
  height: 15px;
  transform: translateY(-50%);
  fill: none;
  stroke: var(--text-3);
  stroke-width: 2;
  stroke-linecap: round;
  pointer-events: none;
}

.input,
.select {
  width: 100%;
  padding: 7px 12px;
  border-radius: 10px;
  border: 1px solid transparent;
  background: var(--fill);
  color: var(--text);
  font: inherit;
  font-size: 13px;
  outline: none;
  transition:
    border-color 120ms,
    box-shadow 120ms,
    background 120ms;
}

.search-wrap .input {
  padding-left: 34px;
  border-radius: 999px;
}

.input::placeholder {
  color: var(--text-3);
}

.input:focus,
.select:focus {
  border-color: var(--brand);
  background: var(--surface);
  box-shadow: 0 0 0 3px var(--brand-tint);
}

.select option {
  background: var(--surface);
  color: var(--text);
}

.list {
  flex: 1 1 auto;
  overflow-y: auto;
  padding: 2px 6px 8px;
  min-height: 80px;
  scrollbar-width: thin;
  scrollbar-color: var(--border-strong) transparent;
}

.status {
  padding: 20px 12px;
  text-align: center;
  color: var(--text-3);
  font-size: 12px;
}

.group-heading {
  padding: 10px 10px 4px;
  font-size: 11px;
  font-weight: 600;
  color: var(--text-3);
  letter-spacing: 0.04em;
}

.row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 7px 10px;
  border-radius: 8px;
  cursor: pointer;
  user-select: none;
}

.row:hover {
  background: var(--fill);
}

.row.highlighted {
  background: var(--fill-hover);
}

.row input[type='checkbox'] {
  appearance: none;
  flex: none;
  position: relative;
  width: 16px;
  height: 16px;
  margin: 0;
  border-radius: 5px;
  border: 1.5px solid var(--border-strong);
  background: var(--surface);
  pointer-events: none;
  transition:
    background 120ms,
    border-color 120ms;
}

.row input[type='checkbox']:checked {
  background: var(--brand);
  border-color: var(--brand);
}

.row input[type='checkbox']:checked::after {
  content: '';
  position: absolute;
  left: 4.5px;
  top: 1.5px;
  width: 4px;
  height: 8px;
  border: solid var(--on-brand);
  border-width: 0 2px 2px 0;
  transform: rotate(45deg);
}

.row:has(input:checked) .row-name {
  color: var(--brand-ink);
  font-weight: 600;
}

.row-name {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.new-folder-bar {
  padding: 8px 12px;
  border-top: 1px solid var(--border);
}

.new-folder-form {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.new-folder-actions {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
}

.error-msg {
  color: var(--danger);
  font-size: 12px;
}

.footer {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  padding: 10px 12px 12px;
  border-top: 1px solid var(--border);
}

.btn {
  cursor: pointer;
  padding: 6px 14px;
  border-radius: 999px;
  border: 1px solid var(--border);
  background: var(--surface);
  color: var(--text);
  font: inherit;
  font-size: 12px;
  font-weight: 500;
  transition:
    background 120ms,
    color 120ms;
}

.btn:hover {
  background: var(--fill-hover);
}

.btn:focus-visible,
.target:focus-visible {
  outline: 2px solid var(--brand);
  outline-offset: 2px;
}

.btn-primary {
  background: var(--brand);
  border-color: var(--brand);
  color: var(--on-brand);
  font-weight: 600;
}

.btn-primary:hover {
  background: var(--brand-press);
  border-color: var(--brand-press);
}

.btn-link {
  border-color: transparent;
  background: transparent;
  color: var(--brand-ink);
  padding: 6px 10px;
  margin-left: -10px;
  font-weight: 600;
}

.btn-link:hover {
  background: var(--brand-tint);
}

.btn-danger {
  margin-right: auto;
  margin-left: -6px;
  color: var(--danger);
}

.btn-danger:hover {
  background: var(--danger-tint);
}

@keyframes panel-in {
  from {
    opacity: 0;
    transform: scale(0.96);
  }
}

@media (prefers-reduced-motion: reduce) {
  .panel {
    animation: none;
  }
}
`;

let activeCancel: (() => void) | null = null;

/** Pickers that are loading their data and will open soon. */
let pendingOpens = 0;

export function isPickerOpen(): boolean {
  return activeCancel !== null || pendingOpens > 0;
}

/**
 * Counts the picker as open while its data loads, so PBD's preview is kept
 * between closing another menu and the picker mounting. Returns the release.
 */
export function holdPickerOpen(): () => void {
  pendingOpens++;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    pendingOpens--;
  };
}

function positionHost(
  host: HTMLDivElement,
  panel: HTMLDivElement,
  anchor: DOMRect | null,
): void {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const rect = panel.getBoundingClientRect();
  const width = rect.width || PICKER_WIDTH;
  const height = rect.height || 300;

  if (!anchor) {
    host.style.left = `${Math.max(VIEWPORT_MARGIN, Math.round((vw - width) / 2))}px`;
    host.style.top = `${Math.max(VIEWPORT_MARGIN, Math.round((vh - height) / 2))}px`;
    return;
  }

  let left: number;
  if (anchor.right + VIEWPORT_MARGIN + width <= vw - VIEWPORT_MARGIN) {
    left = anchor.right + VIEWPORT_MARGIN;
  } else if (anchor.left - VIEWPORT_MARGIN - width >= VIEWPORT_MARGIN) {
    left = anchor.left - VIEWPORT_MARGIN - width;
  } else {
    left = vw - width - VIEWPORT_MARGIN;
  }
  left = Math.max(
    VIEWPORT_MARGIN,
    Math.min(left, vw - width - VIEWPORT_MARGIN),
  );

  const top = Math.max(
    VIEWPORT_MARGIN,
    Math.min(anchor.top, vh - height - VIEWPORT_MARGIN),
  );

  host.style.left = `${Math.round(left)}px`;
  host.style.top = `${Math.round(top)}px`;
}

export function openPicker(opts: PickerOptions): Promise<PickerResult | null> {
  if (activeCancel) {
    activeCancel();
  }

  return new Promise<PickerResult | null>((resolve) => {
    let closed = false;
    let folders: Folder[] = [];
    let categories: Category[] = [];
    let loading = true;
    let query = '';
    let highlightedIndex = -1;
    let visibleFolderIds: string[] = [];
    let newFolderOpen = false;
    let creating = false;
    const targets = opts.targets;
    let targetIndex = Math.min(
      Math.max(opts.initialTarget ?? 0, 0),
      targets.length - 1,
    );
    const checked = new Set<string>(targets[targetIndex]?.initialFolderIds);

    const host = document.createElement('div');
    host.setAttribute('data-pixstash-host', '');
    host.setAttribute('data-pixstash-picker-host', '');
    applyOverlayTheme(host);
    const shadow = host.attachShadow({ mode: 'closed' });

    const style = document.createElement('style');
    style.textContent = PICKER_STYLES;
    shadow.appendChild(style);

    const panel = document.createElement('div');
    panel.className = 'panel';
    panel.setAttribute('role', 'dialog');

    const header = document.createElement('div');
    header.className = 'header';
    panel.appendChild(header);

    const targetButtons: HTMLButtonElement[] = [];
    if (targets.length > 1) {
      const targetBar = document.createElement('div');
      targetBar.className = 'targets';
      targetBar.setAttribute('role', 'radiogroup');
      targets.forEach((target, index) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'target';
        btn.setAttribute('role', 'radio');
        btn.textContent = target.name;
        btn.title = target.label;
        btn.addEventListener('click', () => selectTarget(index));
        targetBar.appendChild(btn);
        targetButtons.push(btn);
      });
      panel.appendChild(targetBar);
    }

    const searchWrap = document.createElement('div');
    searchWrap.className = 'search-wrap';
    const searchInput = document.createElement('input');
    searchInput.type = 'text';
    searchInput.className = 'input';
    searchInput.placeholder = t('picker.search');
    const searchIcon = document.createElementNS(SVG_NS, 'svg');
    searchIcon.setAttribute('class', 'search-icon');
    searchIcon.setAttribute('viewBox', '0 0 24 24');
    searchIcon.setAttribute('aria-hidden', 'true');
    const searchPath = document.createElementNS(SVG_NS, 'path');
    searchPath.setAttribute(
      'd',
      'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM21 21l-4.3-4.3',
    );
    searchIcon.appendChild(searchPath);
    searchWrap.append(searchIcon, searchInput);
    panel.appendChild(searchWrap);

    const listEl = document.createElement('div');
    listEl.className = 'list';
    panel.appendChild(listEl);

    const newFolderBar = document.createElement('div');
    newFolderBar.className = 'new-folder-bar';

    const newFolderTrigger = document.createElement('button');
    newFolderTrigger.type = 'button';
    newFolderTrigger.className = 'btn btn-link';
    newFolderTrigger.textContent = `+ ${t('picker.newFolder')}`;

    const newFolderForm = document.createElement('div');
    newFolderForm.className = 'new-folder-form';
    newFolderForm.style.display = 'none';

    const newNameInput = document.createElement('input');
    newNameInput.type = 'text';
    newNameInput.className = 'input';
    newNameInput.placeholder = t('picker.folderName');

    const newCatSelect = document.createElement('select');
    newCatSelect.className = 'select';
    newCatSelect.setAttribute('aria-label', t('picker.category'));

    const newErrorEl = document.createElement('div');
    newErrorEl.className = 'error-msg';
    newErrorEl.style.display = 'none';

    const newFolderActions = document.createElement('div');
    newFolderActions.className = 'new-folder-actions';

    const newCancelBtn = document.createElement('button');
    newCancelBtn.type = 'button';
    newCancelBtn.className = 'btn';
    newCancelBtn.textContent = t('picker.cancel');

    const newCreateBtn = document.createElement('button');
    newCreateBtn.type = 'button';
    newCreateBtn.className = 'btn btn-primary';
    newCreateBtn.textContent = t('picker.create');

    newFolderActions.append(newCancelBtn, newCreateBtn);
    newFolderForm.append(
      newNameInput,
      newCatSelect,
      newErrorEl,
      newFolderActions,
    );
    newFolderBar.append(newFolderTrigger, newFolderForm);
    panel.appendChild(newFolderBar);

    const footer = document.createElement('div');
    footer.className = 'footer';

    const unstashBtn = document.createElement('button');
    unstashBtn.type = 'button';
    unstashBtn.className = 'btn btn-link btn-danger';
    unstashBtn.textContent = t('picker.unstash');

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'btn';
    cancelBtn.textContent = t('picker.cancel');

    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'btn btn-primary';
    saveBtn.textContent = t('picker.save');

    footer.append(unstashBtn, cancelBtn, saveBtn);
    panel.appendChild(footer);
    shadow.appendChild(panel);

    const renderCategoryOptions = () => {
      newCatSelect.textContent = '';
      const noneOpt = document.createElement('option');
      noneOpt.value = '';
      noneOpt.textContent = t('picker.noCategory');
      newCatSelect.appendChild(noneOpt);

      const sortedCats = [...categories].sort((a, b) => a.order - b.order);
      for (const cat of sortedCats) {
        const opt = document.createElement('option');
        opt.value = cat.id;
        opt.textContent = cat.name;
        newCatSelect.appendChild(opt);
      }
    };

    const renderList = () => {
      listEl.textContent = '';
      visibleFolderIds = [];

      if (loading) {
        const status = document.createElement('div');
        status.className = 'status';
        status.textContent = t('picker.loading');
        listEl.appendChild(status);
        return;
      }

      const groups = groupFolders(
        folders,
        categories,
        query,
        t('folder.unsorted'),
        opts.categoryFilter,
      );

      if (groups.length === 0) {
        highlightedIndex = -1;
        const status = document.createElement('div');
        status.className = 'status';
        status.textContent = t('picker.empty');
        listEl.appendChild(status);
        return;
      }

      const rowElements: HTMLDivElement[] = [];
      for (const group of groups) {
        const heading = document.createElement('div');
        heading.className = 'group-heading';
        heading.textContent =
          group.categoryName !== null
            ? group.categoryName
            : t('picker.noCategory');
        listEl.appendChild(heading);

        for (const folder of group.folders) {
          const rowIndex = visibleFolderIds.length;
          visibleFolderIds.push(folder.id);

          const row = document.createElement('div');
          row.className = 'row';
          row.dataset.folderId = folder.id;

          const checkbox = document.createElement('input');
          checkbox.type = 'checkbox';
          checkbox.tabIndex = -1;
          checkbox.checked = checked.has(folder.id);

          const nameSpan = document.createElement('span');
          nameSpan.className = 'row-name';
          nameSpan.textContent = folder.name;
          nameSpan.title = folder.name;

          row.append(checkbox, nameSpan);
          row.addEventListener('click', () => {
            toggleFolder(folder.id);
            highlightedIndex = rowIndex;
            updateHighlight();
          });

          listEl.appendChild(row);
          rowElements.push(row);
        }
      }

      if (highlightedIndex >= visibleFolderIds.length) {
        highlightedIndex = visibleFolderIds.length - 1;
      }
      updateHighlight(rowElements);
    };

    const updateHighlight = (precomputedRows?: HTMLDivElement[]) => {
      const rows =
        precomputedRows ??
        Array.from(listEl.querySelectorAll<HTMLDivElement>('.row'));
      rows.forEach((row, idx) => {
        const active = idx === highlightedIndex;
        row.classList.toggle('highlighted', active);
        if (active) {
          row.scrollIntoView({ block: 'nearest' });
        }
      });
    };

    const syncCheckboxes = () => {
      const rows = listEl.querySelectorAll<HTMLDivElement>('.row');
      for (const row of rows) {
        const id = row.dataset.folderId;
        const cb = row.querySelector<HTMLInputElement>(
          'input[type="checkbox"]',
        );
        if (cb && id !== undefined) {
          cb.checked = checked.has(id);
        }
      }
    };

    /** Shows the chosen target and resets the folders to where it is stashed. */
    function renderTarget() {
      const target = targets[targetIndex];
      const label = target?.label ?? '';
      header.textContent = label;
      header.title = label;
      panel.setAttribute('aria-label', label);
      targetButtons.forEach((btn, index) => {
        btn.setAttribute('aria-checked', String(index === targetIndex));
      });
      unstashBtn.style.display = target?.exists ? '' : 'none';
    }

    function selectTarget(index: number) {
      if (index === targetIndex) return;
      targetIndex = index;
      checked.clear();
      for (const id of targets[index]?.initialFolderIds ?? []) checked.add(id);
      renderTarget();
      syncCheckboxes();
      searchInput.focus();
    }

    const toggleFolder = (folderId: string) => {
      toggleFolderSelection(checked, folderId);
      syncCheckboxes();
    };

    const openNewFolderForm = () => {
      newFolderOpen = true;
      newFolderTrigger.style.display = 'none';
      newFolderForm.style.display = 'flex';
      newNameInput.value = '';
      newErrorEl.style.display = 'none';
      newErrorEl.textContent = '';
      renderCategoryOptions();
      if (opts.categoryFilter !== undefined) {
        newCatSelect.value = opts.categoryFilter ?? '';
      }
      positionHost(host, panel, opts.anchor);
      newNameInput.focus();
    };

    const closeNewFolderForm = () => {
      newFolderOpen = false;
      newFolderForm.style.display = 'none';
      newFolderTrigger.style.display = '';
      newErrorEl.style.display = 'none';
      newErrorEl.textContent = '';
      positionHost(host, panel, opts.anchor);
      searchInput.focus();
    };

    const submitNewFolder = async () => {
      if (creating) return;
      creating = true;
      newCreateBtn.disabled = true;
      newErrorEl.style.display = 'none';

      try {
        const res = await sendRequest({
          type: 'createFolder',
          name: newNameInput.value,
          categoryId: newCatSelect.value || null,
        });
        if (closed) return;

        if (!res.ok) {
          const errKey = `picker.error.${res.error}`;
          const localized = t(errKey);
          newErrorEl.textContent = localized === errKey ? res.error : localized;
          newErrorEl.style.display = '';
          positionHost(host, panel, opts.anchor);
          return;
        }

        folders = [...folders, res.folder];
        checked.delete(UNSORTED_FOLDER_ID);
        checked.add(res.folder.id);
        closeNewFolderForm();
        renderList();
        positionHost(host, panel, opts.anchor);
      } catch (err) {
        if (closed) return;
        newErrorEl.textContent =
          err instanceof Error ? err.message : String(err);
        newErrorEl.style.display = '';
      } finally {
        creating = false;
        newCreateBtn.disabled = false;
      }
    };

    const finish = (result: PickerResult | null) => {
      if (closed) return;
      closed = true;
      if (activeCancel === cancel) {
        activeCancel = null;
      }
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyBlock, true);
      window.removeEventListener('keypress', onKeyBlock, true);
      window.removeEventListener('pointerdown', onOutsidePointerDown, true);
      host.remove();
      resolve(result);
    };

    const cancel = () => finish(null);
    const save = () => finish({ targetIndex, folderIds: [...checked] });
    const unstash = () => finish({ targetIndex, folderIds: [], unstash: true });

    activeCancel = cancel;

    const onKeyBlock = (ev: KeyboardEvent) => {
      ev.stopImmediatePropagation();
    };

    const onKeyDown = (ev: KeyboardEvent) => {
      ev.stopImmediatePropagation();
      // Let IME composition (e.g. Chinese input) finish; its Enter picks a
      // candidate and must not save the picker.
      if (ev.isComposing || ev.keyCode === 229) return;

      const activeEl = shadow.activeElement;
      const inNewFolderForm =
        newFolderOpen && activeEl !== null && newFolderForm.contains(activeEl);

      if (ev.key === 'Escape') {
        ev.preventDefault();
        if (newFolderOpen) {
          closeNewFolderForm();
        } else {
          cancel();
        }
        return;
      }

      if (ev.key === 'Enter') {
        ev.preventDefault();
        if (inNewFolderForm) {
          if (activeEl === newCancelBtn) {
            closeNewFolderForm();
          } else {
            void submitNewFolder();
          }
        } else if (activeEl === cancelBtn) {
          cancel();
        } else if (activeEl === unstashBtn) {
          unstash();
        } else if (
          activeEl &&
          targetButtons.includes(activeEl as HTMLButtonElement)
        ) {
          selectTarget(targetButtons.indexOf(activeEl as HTMLButtonElement));
        } else if (activeEl === newFolderTrigger) {
          openNewFolderForm();
        } else {
          save();
        }
        return;
      }

      if (inNewFolderForm) {
        return;
      }

      if (ev.key === 'ArrowDown') {
        ev.preventDefault();
        if (visibleFolderIds.length > 0) {
          highlightedIndex =
            highlightedIndex < visibleFolderIds.length - 1
              ? highlightedIndex + 1
              : 0;
          updateHighlight();
        }
        return;
      }

      if (ev.key === 'ArrowUp') {
        ev.preventDefault();
        if (visibleFolderIds.length > 0) {
          highlightedIndex =
            highlightedIndex > 0
              ? highlightedIndex - 1
              : visibleFolderIds.length - 1;
          updateHighlight();
        }
        return;
      }

      if (ev.key === ' ' || ev.code === 'Space') {
        if (
          highlightedIndex >= 0 &&
          highlightedIndex < visibleFolderIds.length
        ) {
          ev.preventDefault();
          const id = visibleFolderIds[highlightedIndex];
          if (id) toggleFolder(id);
        }
      }
    };

    const onOutsidePointerDown = (ev: PointerEvent) => {
      if (ev.target !== host) {
        cancel();
      }
    };

    searchInput.addEventListener('input', () => {
      query = searchInput.value;
      highlightedIndex = -1;
      renderList();
    });

    newFolderTrigger.addEventListener('click', openNewFolderForm);
    newCancelBtn.addEventListener('click', closeNewFolderForm);
    newCreateBtn.addEventListener('click', () => {
      void submitNewFolder();
    });
    unstashBtn.addEventListener('click', unstash);
    cancelBtn.addEventListener('click', cancel);
    saveBtn.addEventListener('click', save);

    document.documentElement.appendChild(host);
    renderTarget();
    renderList();
    positionHost(host, panel, opts.anchor);

    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyBlock, true);
    window.addEventListener('keypress', onKeyBlock, true);
    window.addEventListener('pointerdown', onOutsidePointerDown, true);

    searchInput.focus();

    void sendRequest({ type: 'listFolders' })
      .then((res) => {
        if (closed) return;
        loading = false;
        if (res.ok) {
          folders = res.folders;
          categories = res.categories;
        }
        renderList();
        renderCategoryOptions();
        positionHost(host, panel, opts.anchor);
      })
      .catch(() => {
        if (closed) return;
        loading = false;
        renderList();
      });
  });
}
