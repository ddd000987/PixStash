import { t } from '../lib/i18n';
import {
  UNSORTED_FOLDER_ID,
  type Category,
  type Folder,
  type Rating,
} from '../lib/types';
import {
  buildInnerSlices,
  buildOuterCells,
  CELL_DEG,
  clampCenter,
  DEAD_ZONE,
  hitTest,
  INNER_OUTER,
  MOVE_THRESHOLD,
  OUTER_INNER,
  OUTER_OUTER,
  outerCellAngles,
  RATING_CELL_DEG,
  RATING_INNER,
  RATING_OUTER,
  ratingCellAngles,
  VIEWPORT_MARGIN,
  type InnerSlice,
  type LockedFolderCell,
  type OuterCell,
  type Point,
  type RadialCategory,
  type RadialFolder,
  type RadialHighlight,
} from './radialGeometry';

export interface RadialTarget {
  name: string;
  label: string;
  exists: boolean;
  folderIds: string[];
  rating?: Rating;
}

export type RadialChoice =
  | { kind: 'folder'; targetIndex: number; folderId: string }
  | { kind: 'rate'; targetIndex: number; folderId: string; rating: Rating }
  | {
      kind: 'newFolder';
      targetIndex: number;
      categoryId: string | null;
      name: string;
    }
  | { kind: 'picker'; targetIndex: number; categoryId?: string | null }
  | { kind: 'remove'; targetIndex: number };

export interface RadialMenuOptions {
  center: Point;
  targets: RadialTarget[];
  initialTarget?: number;
  folders: Folder[];
  categories: Category[];
  onChoose: (choice: RadialChoice) => void;
  onClose?: () => void;
}

export interface RadialMenuController {
  move: (point: Point) => void;
  release: (point: Point | null) => void;
  close: () => void;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const SVG_PAD = 12;
const SVG_HALF = RATING_OUTER + SVG_PAD;
const SVG_SIZE = SVG_HALF * 2;

const RADIAL_STYLES = `
:host {
  all: initial;
  position: fixed;
  inset: 0;
  z-index: 2147483647;
  pointer-events: none;
  font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  color-scheme: light dark;
}

* {
  box-sizing: border-box;
}

.backdrop {
  position: fixed;
  inset: 0;
  pointer-events: none;
}

.backdrop.sticky {
  pointer-events: auto;
}

.wheel {
  position: fixed;
  width: ${SVG_SIZE}px;
  height: ${SVG_SIZE}px;
  pointer-events: none;
  user-select: none;
  filter: drop-shadow(0 8px 24px rgba(0, 0, 0, 0.22));
}

.slice {
  fill: rgba(255, 255, 255, 0.96);
  stroke: rgba(0, 0, 0, 0.14);
  stroke-width: 1;
}

.slice.expanded {
  fill: #eff6ff;
}

.slice.rated {
  fill: #dbeafe;
  stroke: #93c5fd;
}

.slice.active {
  fill: #2563eb;
  stroke: #1d4ed8;
}

.slice.remove.active {
  fill: #dc2626;
  stroke: #b91c1c;
}

.slice.disabled {
  fill: rgba(243, 244, 246, 0.88);
}

.center-circle {
  fill: rgba(255, 255, 255, 0.94);
  stroke: rgba(0, 0, 0, 0.14);
  stroke-width: 1;
}

.label {
  fill: #111827;
  font-size: 11px;
  font-weight: 500;
  text-anchor: middle;
  dominant-baseline: central;
  pointer-events: none;
}

.label.active {
  fill: #ffffff;
  font-weight: 600;
}

.label.disabled {
  fill: #9ca3af;
}

.label.remove {
  fill: #dc2626;
}

.label.remove.active {
  fill: #ffffff;
}

.label.remove.disabled {
  fill: #9ca3af;
}

.label.action {
  fill: #2563eb;
  font-weight: 600;
}

.label.action.active {
  fill: #ffffff;
}

.dot {
  fill: #2563eb;
  pointer-events: none;
}

.dot.active {
  fill: #ffffff;
}

.check {
  fill: #2563eb;
  font-size: 11px;
  font-weight: 700;
  text-anchor: middle;
  dominant-baseline: central;
  pointer-events: none;
}

.check.active {
  fill: #ffffff;
}

.caption {
  position: fixed;
  max-width: 280px;
  padding: 6px 10px;
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.96);
  color: #111827;
  border: 1px solid rgba(0, 0, 0, 0.14);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.18);
  font-size: 12px;
  line-height: 1.4;
  pointer-events: none;
  user-select: none;
  text-align: center;
}

.caption-target {
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.caption-entry {
  color: #2563eb;
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.caption-hint {
  color: #6b7280;
  font-size: 11px;
  margin-top: 2px;
}

.new-folder-box {
  position: fixed;
  width: 220px;
  padding: 10px;
  border-radius: 10px;
  background: #ffffff;
  color: #111827;
  border: 1px solid rgba(0, 0, 0, 0.14);
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.22);
  display: flex;
  flex-direction: column;
  gap: 8px;
  pointer-events: auto;
  font-size: 13px;
}

.new-folder-title {
  font-weight: 600;
  font-size: 12px;
  color: #374151;
}

.new-folder-input {
  width: 100%;
  padding: 6px 8px;
  border-radius: 6px;
  border: 1px solid #d1d5db;
  background: #f9fafb;
  color: #111827;
  font: inherit;
  font-size: 13px;
  outline: none;
}

.new-folder-input:focus {
  border-color: #2563eb;
  background: #ffffff;
}

.new-folder-actions {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
}

.btn {
  cursor: pointer;
  padding: 4px 10px;
  border-radius: 6px;
  border: 1px solid #d1d5db;
  background: #ffffff;
  color: #111827;
  font: inherit;
  font-size: 12px;
  font-weight: 500;
}

.btn:hover {
  background: #f3f4f6;
}

.btn-primary {
  background: #2563eb;
  border-color: #2563eb;
  color: #ffffff;
}

.btn-primary:hover {
  background: #1d4ed8;
}

@media (prefers-color-scheme: dark) {
  .wheel {
    filter: drop-shadow(0 8px 24px rgba(0, 0, 0, 0.55));
  }

  .slice {
    fill: rgba(31, 41, 55, 0.96);
    stroke: rgba(255, 255, 255, 0.14);
  }

  .slice.expanded {
    fill: #1e3a5f;
  }

  .slice.rated {
    fill: #1e3a5f;
    stroke: #3b82f6;
  }

  .slice.active {
    fill: #2563eb;
    stroke: #3b82f6;
  }

  .slice.remove.active {
    fill: #dc2626;
    stroke: #ef4444;
  }

  .slice.disabled {
    fill: rgba(17, 24, 39, 0.88);
  }

  .center-circle {
    fill: rgba(31, 41, 55, 0.95);
    stroke: rgba(255, 255, 255, 0.14);
  }

  .label {
    fill: #f3f4f6;
  }

  .label.disabled {
    fill: #6b7280;
  }

  .label.remove {
    fill: #f87171;
  }

  .label.remove.disabled {
    fill: #6b7280;
  }

  .label.action {
    fill: #93c5fd;
  }

  .dot {
    fill: #60a5fa;
  }

  .check {
    fill: #60a5fa;
  }

  .caption {
    background: rgba(31, 41, 55, 0.96);
    color: #f3f4f6;
    border-color: rgba(255, 255, 255, 0.14);
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.55);
  }

  .caption-entry {
    color: #93c5fd;
  }

  .caption-hint {
    color: #9ca3af;
  }

  .new-folder-box {
    background: #1f2937;
    color: #f3f4f6;
    border-color: rgba(255, 255, 255, 0.14);
    box-shadow: 0 12px 32px rgba(0, 0, 0, 0.55);
  }

  .new-folder-title {
    color: #d1d5db;
  }

  .new-folder-input {
    background: #111827;
    color: #f3f4f6;
    border-color: #374151;
  }

  .new-folder-input:focus {
    border-color: #60a5fa;
    background: #111827;
  }

  .btn {
    background: #374151;
    border-color: #4b5563;
    color: #f3f4f6;
  }

  .btn:hover {
    background: #4b5563;
  }

  .btn-primary {
    background: #2563eb;
    border-color: #2563eb;
    color: #ffffff;
  }

  .btn-primary:hover {
    background: #3b82f6;
  }
}
`;

let activeClose: (() => void) | null = null;
const closeListeners = new Set<() => void>();

export function isRadialMenuOpen(): boolean {
  return activeClose !== null;
}

export function onRadialMenuClose(listener: () => void): () => void {
  closeListeners.add(listener);
  return () => {
    closeListeners.delete(listener);
  };
}

function polar(cx: number, cy: number, r: number, deg: number): Point {
  const rad = ((deg - 90) * Math.PI) / 180;
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  };
}

function sectorPath(
  cx: number,
  cy: number,
  rIn: number,
  rOut: number,
  startDeg: number,
  endDeg: number,
): string {
  const p1 = polar(cx, cy, rOut, startDeg);
  const p2 = polar(cx, cy, rOut, endDeg);
  const p3 = polar(cx, cy, rIn, endDeg);
  const p4 = polar(cx, cy, rIn, startDeg);
  const sweep = endDeg - startDeg;
  const largeArc = sweep > 180 ? 1 : 0;
  return (
    `M ${p1.x.toFixed(2)} ${p1.y.toFixed(2)} ` +
    `A ${rOut} ${rOut} 0 ${largeArc} 1 ${p2.x.toFixed(2)} ${p2.y.toFixed(2)} ` +
    `L ${p3.x.toFixed(2)} ${p3.y.toFixed(2)} ` +
    `A ${rIn} ${rIn} 0 ${largeArc} 0 ${p4.x.toFixed(2)} ${p4.y.toFixed(2)} Z`
  );
}

function truncateLabel(text: string, maxChars: number): string {
  const chars = Array.from(text);
  if (chars.length <= maxChars) return text;
  return `${chars.slice(0, Math.max(1, maxChars - 1)).join('')}…`;
}

function prepareCategories(
  folders: Folder[],
  categories: Category[],
): {
  categoriesWithFolders: RadialCategory[];
  noCategoryFolders: RadialFolder[];
} {
  const unsortedLabel = t('folder.unsorted');
  const displayName = (folder: Folder): string =>
    folder.id === UNSORTED_FOLDER_ID && folder.name === ''
      ? unsortedLabel
      : folder.name;

  const sortedCategories = [...categories].sort((a, b) => a.order - b.order);
  const categoryIds = new Set(sortedCategories.map((c) => c.id));

  const categoriesWithFolders: RadialCategory[] = sortedCategories.map(
    (cat) => ({
      id: cat.id,
      name: cat.name,
      folders: folders
        .filter((f) => f.categoryId === cat.id)
        .sort((a, b) => a.order - b.order)
        .map((f) => ({ id: f.id, name: displayName(f) })),
    }),
  );

  const noCategoryFolders: RadialFolder[] = folders
    .filter((f) => f.categoryId === null || !categoryIds.has(f.categoryId))
    .sort((a, b) => {
      if (a.id === UNSORTED_FOLDER_ID && b.id !== UNSORTED_FOLDER_ID) return -1;
      if (b.id === UNSORTED_FOLDER_ID && a.id !== UNSORTED_FOLDER_ID) return 1;
      return a.order - b.order;
    })
    .map((f) => ({ id: f.id, name: displayName(f) }));

  return { categoriesWithFolders, noCategoryFolders };
}

function sliceLabel(slice: InnerSlice): string {
  switch (slice.kind) {
    case 'more':
      return t('radial.more');
    case 'remove':
      return t('picker.unstash');
    case 'category':
      return slice.categoryId === null ? t('picker.noCategory') : slice.name;
  }
}

function cellLabel(cell: OuterCell): string {
  switch (cell.kind) {
    case 'folder':
      return cell.name;
    case 'new':
      return t('radial.new');
    case 'more':
      return t('radial.more');
  }
}

export function openRadialMenu(opts: RadialMenuOptions): RadialMenuController {
  if (activeClose) {
    activeClose();
  }

  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const openPoint = { x: opts.center.x, y: opts.center.y };
  const center = clampCenter(openPoint, { width: vw, height: vh });
  const targets = opts.targets;
  let targetIndex = Math.min(
    Math.max(opts.initialTarget ?? 0, 0),
    Math.max(0, targets.length - 1),
  );

  const { categoriesWithFolders, noCategoryFolders } = prepareCategories(
    opts.folders,
    opts.categories,
  );
  const innerSlices = buildInnerSlices(
    categoriesWithFolders,
    noCategoryFolders,
  );

  let closed = false;
  let moved = false;
  let sticky = false;
  let newFolderCategoryId: string | null | undefined = undefined;
  let expandedSliceIndex: number | null = null;
  let lockedCell: LockedFolderCell | null = null;
  let highlight: RadialHighlight = { kind: 'none' };

  const host = document.createElement('div');
  host.setAttribute('data-pixstash-host', '');
  host.setAttribute('data-pixstash-radial-host', '');
  const shadow = host.attachShadow({ mode: 'closed' });

  const style = document.createElement('style');
  style.textContent = RADIAL_STYLES;
  shadow.appendChild(style);

  const backdrop = document.createElement('div');
  backdrop.className = 'backdrop';
  shadow.appendChild(backdrop);

  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'wheel');
  svg.setAttribute('viewBox', `0 0 ${SVG_SIZE} ${SVG_SIZE}`);
  svg.style.left = `${Math.round(center.x - SVG_HALF)}px`;
  svg.style.top = `${Math.round(center.y - SVG_HALF)}px`;
  shadow.appendChild(svg);

  const caption = document.createElement('div');
  caption.className = 'caption';
  shadow.appendChild(caption);

  let newFolderBox: HTMLDivElement | null = null;
  let newFolderInput: HTMLInputElement | null = null;

  const currentTarget = (): RadialTarget =>
    targets[targetIndex] ?? {
      name: '',
      label: '',
      exists: false,
      folderIds: [],
    };

  // Outermost ring drawn by the last render, so the caption hugs the menu.
  let drawnRadius = INNER_OUTER;

  const positionCaption = () => {
    const curVw = window.innerWidth;
    const curVh = window.innerHeight;
    const rect = caption.getBoundingClientRect();
    const width = rect.width || 180;
    const height = rect.height || 36;
    const left = Math.max(
      VIEWPORT_MARGIN,
      Math.min(center.x - width / 2, curVw - width - VIEWPORT_MARGIN),
    );
    const belowTop = center.y + drawnRadius + 6;
    const aboveTop = center.y - drawnRadius - height - 6;
    let top: number;
    if (belowTop + height <= curVh - VIEWPORT_MARGIN) {
      top = belowTop;
    } else if (aboveTop >= VIEWPORT_MARGIN) {
      top = aboveTop;
    } else {
      top = Math.max(
        VIEWPORT_MARGIN,
        Math.min(center.y - height / 2, curVh - height - VIEWPORT_MARGIN),
      );
    }
    caption.style.left = `${Math.round(left)}px`;
    caption.style.top = `${Math.round(top)}px`;
  };

  const highlightedEntryName = (): string => {
    if (highlight.kind === 'inner') {
      const slice = innerSlices[highlight.sliceIndex];
      return slice ? sliceLabel(slice) : '';
    }
    if (highlight.kind === 'outer') {
      const slice = innerSlices[highlight.sliceIndex];
      if (slice && slice.kind === 'category') {
        const cell = buildOuterCells(slice.folders)[highlight.cellIndex];
        return cell ? cellLabel(cell) : '';
      }
    }
    if (highlight.kind === 'rating') {
      const slice = innerSlices[highlight.sliceIndex];
      if (slice && slice.kind === 'category') {
        const cell = buildOuterCells(slice.folders)[highlight.cellIndex];
        if (cell && cell.kind === 'folder') {
          return t('toast.withRating', {
            message: cell.name,
            rating: t(`rating.n${highlight.rating}`),
          });
        }
      }
    }
    return '';
  };

  const renderCaption = () => {
    caption.textContent = '';
    const target = currentTarget();

    const targetEl = document.createElement('div');
    targetEl.className = 'caption-target';
    targetEl.textContent = target.name || target.label;
    caption.appendChild(targetEl);

    const entryName = highlightedEntryName();
    if (entryName) {
      const entryEl = document.createElement('div');
      entryEl.className = 'caption-entry';
      entryEl.textContent = entryName;
      caption.appendChild(entryEl);
    }

    if (targets.length > 1) {
      const hintEl = document.createElement('div');
      hintEl.className = 'caption-hint';
      hintEl.textContent = t('radial.wheelHint');
      caption.appendChild(hintEl);
    }

    positionCaption();
  };

  const render = () => {
    svg.textContent = '';
    drawnRadius = INNER_OUTER;
    const target = currentTarget();
    const memberSet = new Set(target.folderIds);
    const cx = SVG_HALF;
    const cy = SVG_HALF;

    // Inner ring slices
    for (const slice of innerSlices) {
      const startDeg = slice.angle - slice.span / 2;
      const endDeg = slice.angle + slice.span / 2;
      const isDisabled = slice.kind === 'remove' && !target.exists;
      const isActive =
        highlight.kind === 'inner' && highlight.sliceIndex === slice.index;
      const isExpanded =
        slice.kind === 'category' && expandedSliceIndex === slice.index;

      const path = document.createElementNS(SVG_NS, 'path');
      path.setAttribute(
        'd',
        sectorPath(cx, cy, DEAD_ZONE, INNER_OUTER, startDeg, endDeg),
      );
      const classes = ['slice'];
      if (slice.kind === 'remove') classes.push('remove');
      if (isDisabled) classes.push('disabled');
      else if (isActive) classes.push('active');
      else if (isExpanded) classes.push('expanded');
      path.setAttribute('class', classes.join(' '));
      svg.appendChild(path);

      const labelPos = polar(cx, cy, (DEAD_ZONE + INNER_OUTER) / 2, slice.angle);
      const text = document.createElementNS(SVG_NS, 'text');
      text.setAttribute('x', labelPos.x.toFixed(1));
      text.setAttribute('y', labelPos.y.toFixed(1));
      const labelClasses = ['label'];
      if (slice.kind === 'remove') labelClasses.push('remove');
      if (slice.kind === 'more') labelClasses.push('action');
      if (isDisabled) labelClasses.push('disabled');
      else if (isActive) labelClasses.push('active');
      text.setAttribute('class', labelClasses.join(' '));
      text.textContent = truncateLabel(sliceLabel(slice), 8);
      svg.appendChild(text);

      // Category membership indicator dot
      if (
        slice.kind === 'category' &&
        slice.folders.some((f) => memberSet.has(f.id))
      ) {
        const dotPos = polar(cx, cy, INNER_OUTER - 9, slice.angle);
        const dot = document.createElementNS(SVG_NS, 'circle');
        dot.setAttribute('cx', dotPos.x.toFixed(1));
        dot.setAttribute('cy', dotPos.y.toFixed(1));
        dot.setAttribute('r', '3.2');
        dot.setAttribute('class', isActive ? 'dot active' : 'dot');
        svg.appendChild(dot);
      }
    }

    // Outer arc for the expanded category
    if (expandedSliceIndex !== null) {
      const expanded = innerSlices[expandedSliceIndex];
      if (expanded && expanded.kind === 'category') {
        const cells = buildOuterCells(expanded.folders);
        const angles = outerCellAngles(expanded.angle, cells.length);
        if (cells.length > 0) drawnRadius = OUTER_OUTER;

        cells.forEach((cell, cellIndex) => {
          const cellAngle = angles[cellIndex]!;
          const startDeg = cellAngle - CELL_DEG / 2;
          const endDeg = cellAngle + CELL_DEG / 2;
          const isActive =
            highlight.kind === 'outer' &&
            highlight.sliceIndex === expanded.index &&
            highlight.cellIndex === cellIndex;
          const isLocked =
            lockedCell !== null &&
            lockedCell.sliceIndex === expanded.index &&
            lockedCell.cellIndex === cellIndex;

          const path = document.createElementNS(SVG_NS, 'path');
          path.setAttribute(
            'd',
            sectorPath(cx, cy, OUTER_INNER, OUTER_OUTER, startDeg, endDeg),
          );
          const cellClasses = ['slice'];
          if (isActive) cellClasses.push('active');
          else if (isLocked) cellClasses.push('expanded');
          path.setAttribute('class', cellClasses.join(' '));
          svg.appendChild(path);

          const isMember =
            cell.kind === 'folder' && memberSet.has(cell.folderId);
          const labelPos = polar(
            cx,
            cy,
            (OUTER_INNER + OUTER_OUTER) / 2,
            cellAngle,
          );
          const text = document.createElementNS(SVG_NS, 'text');
          text.setAttribute('x', labelPos.x.toFixed(1));
          text.setAttribute('y', labelPos.y.toFixed(1));
          const labelClasses = ['label'];
          if (cell.kind === 'new' || cell.kind === 'more') {
            labelClasses.push('action');
          }
          if (isActive) labelClasses.push('active');
          text.setAttribute('class', labelClasses.join(' '));
          text.textContent = truncateLabel(cellLabel(cell), 9);
          svg.appendChild(text);

          if (isMember) {
            const checkPos = polar(cx, cy, OUTER_OUTER - 10, cellAngle);
            const check = document.createElementNS(SVG_NS, 'text');
            check.setAttribute('x', checkPos.x.toFixed(1));
            check.setAttribute('y', checkPos.y.toFixed(1));
            check.setAttribute('class', isActive ? 'check active' : 'check');
            check.textContent = '✓';
            svg.appendChild(check);
          }
        });

        // Rating arc for the highlighted or locked folder cell
        const ratingHost: LockedFolderCell | null =
          lockedCell !== null
            ? lockedCell
            : highlight.kind === 'rating'
              ? {
                  sliceIndex: highlight.sliceIndex,
                  cellIndex: highlight.cellIndex,
                }
              : highlight.kind === 'outer'
                ? {
                    sliceIndex: highlight.sliceIndex,
                    cellIndex: highlight.cellIndex,
                  }
                : null;

        if (ratingHost && ratingHost.sliceIndex === expanded.index) {
          const hostCell = cells[ratingHost.cellIndex];
          const hostAngle = angles[ratingHost.cellIndex];
          if (
            hostCell &&
            hostCell.kind === 'folder' &&
            hostAngle !== undefined
          ) {
            drawnRadius = RATING_OUTER;
            const ratingAngles = ratingCellAngles(hostAngle);
            const currentRating = target.rating ?? 0;

            ratingAngles.forEach((ratingAngle, idx) => {
              const value = (idx + 1) as Rating;
              const startDeg = ratingAngle - RATING_CELL_DEG / 2;
              const endDeg = ratingAngle + RATING_CELL_DEG / 2;
              const isRatingActive =
                highlight.kind === 'rating' &&
                highlight.sliceIndex === expanded.index &&
                highlight.cellIndex === ratingHost.cellIndex &&
                highlight.rating === value;
              const isFilled = value <= currentRating;

              const path = document.createElementNS(SVG_NS, 'path');
              path.setAttribute(
                'd',
                sectorPath(
                  cx,
                  cy,
                  RATING_INNER,
                  RATING_OUTER,
                  startDeg,
                  endDeg,
                ),
              );
              const classes = ['slice'];
              if (isRatingActive) classes.push('active');
              else if (isFilled) classes.push('rated');
              path.setAttribute('class', classes.join(' '));
              svg.appendChild(path);

              const labelPos = polar(
                cx,
                cy,
                (RATING_INNER + RATING_OUTER) / 2,
                ratingAngle,
              );
              const text = document.createElementNS(SVG_NS, 'text');
              text.setAttribute('x', labelPos.x.toFixed(1));
              text.setAttribute('y', labelPos.y.toFixed(1));
              const labelClasses = ['label'];
              if (isRatingActive) labelClasses.push('active');
              else if (isFilled) labelClasses.push('action');
              text.setAttribute('class', labelClasses.join(' '));
              text.textContent = t('rating.short', { count: value });
              svg.appendChild(text);
            });
          }
        }
      }
    }

    // Center dead-zone circle
    const centerCircle = document.createElementNS(SVG_NS, 'circle');
    centerCircle.setAttribute('cx', String(cx));
    centerCircle.setAttribute('cy', String(cy));
    centerCircle.setAttribute('r', String(DEAD_ZONE));
    centerCircle.setAttribute('class', 'center-circle');
    svg.appendChild(centerCircle);

    renderCaption();
  };

  const enterSticky = () => {
    if (sticky) return;
    sticky = true;
    backdrop.classList.add('sticky');
  };

  const openNewFolderInput = (categoryId: string | null) => {
    newFolderCategoryId = categoryId;
    enterSticky();

    const box = document.createElement('div');
    box.className = 'new-folder-box';

    const title = document.createElement('div');
    title.className = 'new-folder-title';
    title.textContent = t('picker.newFolder');

    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'new-folder-input';
    input.placeholder = t('picker.folderName');

    const actions = document.createElement('div');
    actions.className = 'new-folder-actions';

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'btn';
    cancelBtn.textContent = t('picker.cancel');
    cancelBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      close();
    });

    const createBtn = document.createElement('button');
    createBtn.type = 'button';
    createBtn.className = 'btn btn-primary';
    createBtn.textContent = t('picker.create');
    createBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      submitNewFolder();
    });

    actions.append(cancelBtn, createBtn);
    box.append(title, input, actions);
    shadow.appendChild(box);

    newFolderBox = box;
    newFolderInput = input;

    const curVw = window.innerWidth;
    const curVh = window.innerHeight;
    const width = 220;
    const height = 104;
    const left = Math.max(
      VIEWPORT_MARGIN,
      Math.min(center.x - width / 2, curVw - width - VIEWPORT_MARGIN),
    );
    const top = Math.max(
      VIEWPORT_MARGIN,
      Math.min(center.y - height / 2, curVh - height - VIEWPORT_MARGIN),
    );
    box.style.left = `${Math.round(left)}px`;
    box.style.top = `${Math.round(top)}px`;

    input.focus();
  };

  const submitNewFolder = () => {
    if (newFolderCategoryId === undefined || !newFolderInput) return;
    const name = newFolderInput.value;
    const categoryId = newFolderCategoryId;
    const chosenTarget = targetIndex;
    close();
    opts.onChoose({
      kind: 'newFolder',
      targetIndex: chosenTarget,
      categoryId,
      name,
    });
  };

  const updatePointer = (point: Point) => {
    const result = hitTest(
      {
        center,
        innerSlices,
        expandedSliceIndex,
        lockedCell,
        canRemove: currentTarget().exists,
      },
      point,
    );
    const lockedChanged =
      result.lockedCell?.sliceIndex !== lockedCell?.sliceIndex ||
      result.lockedCell?.cellIndex !== lockedCell?.cellIndex;
    const changed =
      result.expandedSliceIndex !== expandedSliceIndex ||
      lockedChanged ||
      result.highlight.kind !== highlight.kind ||
      (result.highlight.kind === 'inner' &&
        highlight.kind === 'inner' &&
        result.highlight.sliceIndex !== highlight.sliceIndex) ||
      (result.highlight.kind === 'outer' &&
        highlight.kind === 'outer' &&
        (result.highlight.sliceIndex !== highlight.sliceIndex ||
          result.highlight.cellIndex !== highlight.cellIndex)) ||
      (result.highlight.kind === 'rating' &&
        highlight.kind === 'rating' &&
        (result.highlight.sliceIndex !== highlight.sliceIndex ||
          result.highlight.cellIndex !== highlight.cellIndex ||
          result.highlight.rating !== highlight.rating));

    expandedSliceIndex = result.expandedSliceIndex;
    lockedCell = result.lockedCell;
    highlight = result.highlight;
    if (changed) render();
  };

  const activateHighlight = (fromStickyClick: boolean) => {
    if (highlight.kind === 'none') {
      close();
      return;
    }

    if (highlight.kind === 'inner') {
      const slice = innerSlices[highlight.sliceIndex];
      if (!slice) {
        close();
        return;
      }
      if (slice.kind === 'category') {
        if (!fromStickyClick) enterSticky();
        return;
      }
      if (slice.kind === 'more') {
        const chosenTarget = targetIndex;
        // Choose first: the picker flow marks itself open before this menu
        // closes, so close listeners keep PBD's preview.
        opts.onChoose({ kind: 'picker', targetIndex: chosenTarget });
        close();
        return;
      }
      if (slice.kind === 'remove') {
        if (currentTarget().exists) {
          const chosenTarget = targetIndex;
          close();
          opts.onChoose({ kind: 'remove', targetIndex: chosenTarget });
        } else {
          close();
        }
        return;
      }
    }

    if (highlight.kind === 'outer') {
      const slice = innerSlices[highlight.sliceIndex];
      if (!slice || slice.kind !== 'category') {
        close();
        return;
      }
      const cell = buildOuterCells(slice.folders)[highlight.cellIndex];
      if (!cell) {
        close();
        return;
      }
      if (cell.kind === 'folder') {
        const chosenTarget = targetIndex;
        close();
        opts.onChoose({
          kind: 'folder',
          targetIndex: chosenTarget,
          folderId: cell.folderId,
        });
        return;
      }
      if (cell.kind === 'more') {
        const chosenTarget = targetIndex;
        opts.onChoose({
          kind: 'picker',
          targetIndex: chosenTarget,
          categoryId: slice.categoryId,
        });
        close();
        return;
      }
      if (cell.kind === 'new') {
        openNewFolderInput(slice.categoryId);
      }
      return;
    }

    if (highlight.kind === 'rating') {
      const slice = innerSlices[highlight.sliceIndex];
      if (!slice || slice.kind !== 'category') {
        close();
        return;
      }
      const cell = buildOuterCells(slice.folders)[highlight.cellIndex];
      if (!cell || cell.kind !== 'folder') {
        close();
        return;
      }
      const chosenTarget = targetIndex;
      const rating = highlight.rating;
      close();
      opts.onChoose({
        kind: 'rate',
        targetIndex: chosenTarget,
        folderId: cell.folderId,
        rating,
      });
    }
  };

  const onBackdropMove = (ev: PointerEvent) => {
    if (closed || newFolderCategoryId !== undefined) return;
    moved = true;
    updatePointer({ x: ev.clientX, y: ev.clientY });
  };

  const isFolderHighlight = (): boolean => {
    if (lockedCell !== null || highlight.kind === 'rating') return true;
    if (highlight.kind !== 'outer') return false;
    const slice = innerSlices[highlight.sliceIndex];
    if (!slice || slice.kind !== 'category') return false;
    return buildOuterCells(slice.folders)[highlight.cellIndex]?.kind === 'folder';
  };

  const onBackdropClick = (ev: MouseEvent) => {
    ev.preventDefault();
    ev.stopPropagation();
    if (closed) return;
    if (newFolderCategoryId !== undefined) {
      close();
      return;
    }
    const pt = { x: ev.clientX, y: ev.clientY };
    const dist = Math.hypot(pt.x - center.x, pt.y - center.y);
    const maxRadius = isFolderHighlight()
      ? RATING_OUTER
      : expandedSliceIndex !== null
        ? OUTER_OUTER
        : INNER_OUTER;
    if (dist < DEAD_ZONE || dist > maxRadius) {
      close();
      return;
    }
    moved = true;
    updatePointer(pt);
    activateHighlight(true);
  };

  backdrop.addEventListener('pointermove', onBackdropMove);
  backdrop.addEventListener('click', onBackdropClick);

  const onWheel = (ev: WheelEvent) => {
    ev.preventDefault();
    ev.stopImmediatePropagation();
    if (closed || newFolderCategoryId !== undefined || targets.length <= 1) {
      return;
    }
    const step = ev.deltaY >= 0 ? 1 : -1;
    targetIndex = (targetIndex + step + targets.length) % targets.length;
    if (
      highlight.kind === 'inner' &&
      innerSlices[highlight.sliceIndex]?.kind === 'remove' &&
      !currentTarget().exists
    ) {
      highlight = { kind: 'none' };
    }
    render();
  };

  const onKeyBlock = (ev: KeyboardEvent) => {
    ev.stopImmediatePropagation();
  };

  const onKeyDown = (ev: KeyboardEvent) => {
    ev.stopImmediatePropagation();
    if (ev.isComposing || ev.keyCode === 229) return;
    if (ev.key === 'Escape') {
      ev.preventDefault();
      close();
      return;
    }
    if (newFolderCategoryId !== undefined && ev.key === 'Enter') {
      ev.preventDefault();
      submitNewFolder();
    }
  };

  const onBlur = () => {
    close();
  };

  const onVisibilityChange = () => {
    if (document.hidden) close();
  };

  const close = () => {
    if (closed) return;
    closed = true;
    if (activeClose === close) {
      activeClose = null;
    }
    window.removeEventListener('wheel', onWheel, true);
    window.removeEventListener('keydown', onKeyDown, true);
    window.removeEventListener('keyup', onKeyBlock, true);
    window.removeEventListener('keypress', onKeyBlock, true);
    window.removeEventListener('blur', onBlur);
    document.removeEventListener('visibilitychange', onVisibilityChange);
    newFolderBox?.remove();
    host.remove();
    opts.onClose?.();
    for (const listener of closeListeners) listener();
  };

  activeClose = close;

  window.addEventListener('wheel', onWheel, { capture: true, passive: false });
  window.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('keyup', onKeyBlock, true);
  window.addEventListener('keypress', onKeyBlock, true);
  window.addEventListener('blur', onBlur);
  document.addEventListener('visibilitychange', onVisibilityChange);

  document.documentElement.appendChild(host);
  render();

  return {
    move(point) {
      if (closed || newFolderCategoryId !== undefined) return;
      if (!moved) {
        if (
          Math.hypot(point.x - openPoint.x, point.y - openPoint.y) <
          MOVE_THRESHOLD
        ) {
          return;
        }
        moved = true;
      }
      updatePointer(point);
    },
    release(point) {
      if (closed || newFolderCategoryId !== undefined) return;
      if (point === null) {
        close();
        return;
      }
      if (!moved) {
        if (
          Math.hypot(point.x - openPoint.x, point.y - openPoint.y) >=
          MOVE_THRESHOLD
        ) {
          moved = true;
        } else {
          enterSticky();
          return;
        }
      }
      updatePointer(point);
      activateHighlight(false);
    },
    close,
  };
}
