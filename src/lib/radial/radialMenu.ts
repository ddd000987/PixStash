import { t } from '../i18n';
import { applyOverlayTheme, OVERLAY_THEME_CSS } from './theme';
import {
  UNSORTED_FOLDER_ID,
  type Category,
  type Folder,
  type Rating,
} from '../types';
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
// Each slice is drawn this far inside its hit area and then stroked with its
// own color at twice this width, which rounds the corners and leaves a gap.
const SLICE_ROUND = 3;
const SLICE_INSET = SLICE_ROUND + 1.5;
// How far the highlighted slice moves outward.
const SLICE_POP = 3;

const ICON_PATHS = {
  trash:
    'M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2',
  plus: 'M12 5v14M5 12h14',
  dots: 'M5 12h.01M12 12h.01M19 12h.01',
  close: 'M17 7 7 17M7 7l10 10',
} as const;
type IconName = keyof typeof ICON_PATHS;

const RADIAL_STYLES = `
:host {
  all: initial;
  position: fixed;
  inset: 0;
  z-index: 2147483647;
  pointer-events: none;
  font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto,
    "Noto Sans TC", "Microsoft JhengHei", sans-serif;
}

${OVERLAY_THEME_CSS}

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
  overflow: visible;
  filter: var(--wheel-shadow);
  transform-origin: 50% 50%;
  animation: wheel-in 160ms cubic-bezier(0.2, 0.8, 0.2, 1);
}

.seg {
  --f: var(--surface);
  --ink: var(--text);
}

.seg.expanded,
.seg.rated {
  --f: var(--brand-tint);
  --ink: var(--brand-ink);
}

.seg.member,
.seg.action {
  --ink: var(--brand-ink);
}

.seg.remove {
  --ink: var(--text-2);
}

.seg.disabled {
  --f: var(--surface-muted);
  --ink: var(--text-disabled);
}

.seg.enter {
  animation: seg-in 160ms ease-out both;
}

.seg.active {
  --f: var(--brand);
  --ink: var(--on-brand);
  transform: translate(var(--dx), var(--dy));
  animation: seg-pop 140ms ease-out;
}

.seg.active.soft {
  --f: var(--brand-tint-strong);
  --ink: var(--brand-ink);
}

.seg.remove.active {
  --f: var(--danger);
  --ink: #ffffff;
}

.slice {
  fill: var(--f);
  stroke: var(--f);
  stroke-width: ${SLICE_ROUND * 2};
  stroke-linejoin: round;
}

.seg.active .slice {
  animation: slice-fill 140ms ease-out;
}

.label {
  fill: var(--ink);
  font-size: 12px;
  font-weight: 500;
  text-anchor: middle;
  dominant-baseline: central;
  pointer-events: none;
}

.seg.active .label,
.seg.member .label,
.seg.action .label,
.seg.expanded .label {
  font-weight: 600;
}

.icon {
  fill: none;
  stroke: var(--ink);
  stroke-width: 2.6;
  stroke-linecap: round;
  stroke-linejoin: round;
  pointer-events: none;
}

.icon.dots {
  stroke-width: 4.2;
}

.dot,
.check {
  fill: var(--brand);
  pointer-events: none;
}

.seg.active:not(.soft) .dot,
.seg.active .check {
  fill: var(--on-brand);
}

.check {
  font-size: 11px;
  font-weight: 700;
  text-anchor: middle;
  dominant-baseline: central;
}

.center-circle {
  fill: var(--surface);
}

.center-icon {
  fill: none;
  stroke: var(--text-disabled);
  stroke-width: 2.4;
  stroke-linecap: round;
}

.caption {
  position: fixed;
  max-width: 280px;
  padding: 7px 14px;
  border-radius: 12px;
  background: var(--surface);
  color: var(--text);
  border: 1px solid var(--border);
  box-shadow: var(--panel-shadow);
  font-size: 12px;
  line-height: 1.45;
  pointer-events: none;
  user-select: none;
  text-align: center;
  animation: fade-in 160ms ease-out;
}

.caption-target {
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.caption-entry {
  color: var(--brand-ink);
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.caption-hint {
  color: var(--text-2);
  font-size: 11px;
  margin-top: 2px;
}

.new-folder-box {
  position: fixed;
  width: 240px;
  padding: 12px;
  border-radius: 14px;
  background: var(--surface);
  color: var(--text);
  border: 1px solid var(--border);
  box-shadow: var(--panel-shadow);
  display: flex;
  flex-direction: column;
  gap: 10px;
  pointer-events: auto;
  font-size: 13px;
  animation: fade-in 160ms ease-out;
}

.new-folder-title {
  font-weight: 600;
  font-size: 12px;
  color: var(--text-2);
}

.new-folder-input {
  width: 100%;
  padding: 7px 10px;
  border-radius: 8px;
  border: 1px solid var(--border);
  background: var(--surface-muted);
  color: var(--text);
  font: inherit;
  font-size: 13px;
  outline: none;
}

.new-folder-input:focus {
  border-color: var(--brand);
  box-shadow: 0 0 0 3px var(--brand-tint);
}

.new-folder-actions {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
}

.btn {
  cursor: pointer;
  padding: 5px 12px;
  border-radius: 999px;
  border: 1px solid var(--border);
  background: var(--surface-muted);
  color: var(--text);
  font: inherit;
  font-size: 12px;
  font-weight: 500;
}

.btn:hover {
  filter: brightness(0.96);
}

.btn:focus-visible {
  outline: 2px solid var(--brand);
  outline-offset: 2px;
}

.btn-primary {
  background: var(--brand);
  border-color: var(--brand);
  color: var(--on-brand);
}

.btn-primary:hover {
  background: var(--brand-press);
  filter: none;
}

@keyframes wheel-in {
  from {
    opacity: 0;
    transform: scale(0.9);
  }
}

@keyframes seg-in {
  from {
    opacity: 0;
  }
}

@keyframes seg-pop {
  from {
    transform: none;
  }
}

@keyframes slice-fill {
  from {
    fill: var(--surface);
    stroke: var(--surface);
  }
}

@keyframes fade-in {
  from {
    opacity: 0;
  }
}

@media (prefers-reduced-motion: reduce) {
  .wheel,
  .seg,
  .seg .slice,
  .caption,
  .new-folder-box {
    animation: none !important;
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
  inset = 0,
): string {
  // Shrink by a fixed pixel distance on every side, so neighbouring slices
  // keep an even gap at both radii.
  const r1 = rIn + inset;
  const r2 = rOut - inset;
  const mid = (startDeg + endDeg) / 2;
  const outerPad = ((inset / r2) * 180) / Math.PI;
  const innerPad = ((inset / r1) * 180) / Math.PI;
  const s2 = Math.min(startDeg + outerPad, mid);
  const e2 = Math.max(endDeg - outerPad, mid);
  const s1 = Math.min(startDeg + innerPad, mid);
  const e1 = Math.max(endDeg - innerPad, mid);
  const p1 = polar(cx, cy, r2, s2);
  const p2 = polar(cx, cy, r2, e2);
  const p3 = polar(cx, cy, r1, e1);
  const p4 = polar(cx, cy, r1, s1);
  const outerLarge = e2 - s2 > 180 ? 1 : 0;
  const innerLarge = e1 - s1 > 180 ? 1 : 0;
  return (
    `M ${p1.x.toFixed(2)} ${p1.y.toFixed(2)} ` +
    `A ${r2} ${r2} 0 ${outerLarge} 1 ${p2.x.toFixed(2)} ${p2.y.toFixed(2)} ` +
    `L ${p3.x.toFixed(2)} ${p3.y.toFixed(2)} ` +
    `A ${r1} ${r1} 0 ${innerLarge} 0 ${p4.x.toFixed(2)} ${p4.y.toFixed(2)} Z`
  );
}

function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number> = {},
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) {
    el.setAttribute(key, typeof value === 'number' ? value.toFixed(2) : value);
  }
  return el;
}

function iconEl(
  name: IconName,
  x: number,
  y: number,
  size: number,
  className = 'icon',
): SVGPathElement {
  const scale = size / 24;
  return svgEl('path', {
    d: ICON_PATHS[name],
    class: name === 'dots' ? `${className} dots` : className,
    transform: `translate(${(x - size / 2).toFixed(2)} ${(y - size / 2).toFixed(2)}) scale(${scale.toFixed(4)})`,
  });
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
  applyOverlayTheme(host);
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

  // What the previous render showed, so newly revealed rings fade in once
  // instead of on every highlight change.
  let renderedExpanded: number | null = null;
  let renderedRatingHost: string | null = null;

  const render = () => {
    svg.textContent = '';
    drawnRadius = INNER_OUTER;
    const target = currentTarget();
    const memberSet = new Set(target.folderIds);
    const cx = SVG_HALF;
    const cy = SVG_HALF;

    // One group per slice: state classes set the colors through CSS
    // variables, and --dx/--dy push the highlighted slice outward.
    const segment = (classes: string[], angle: number): SVGGElement => {
      const pop = polar(0, 0, SLICE_POP, angle);
      const g = svgEl('g', { class: ['seg', ...classes].join(' ') });
      g.style.setProperty('--dx', `${pop.x.toFixed(2)}px`);
      g.style.setProperty('--dy', `${pop.y.toFixed(2)}px`);
      svg.appendChild(g);
      return g;
    };

    const labelEl = (x: number, y: number, text: string): SVGTextElement => {
      const el = svgEl('text', { x, y, class: 'label' });
      el.textContent = text;
      return el;
    };

    // Label alone, or an icon above a label.
    const fillSegment = (
      g: SVGGElement,
      pos: Point,
      text: string,
      icon?: IconName,
    ) => {
      if (icon) {
        g.appendChild(iconEl(icon, pos.x, pos.y - 8, 14));
        g.appendChild(labelEl(pos.x, pos.y + 8, text));
      } else {
        g.appendChild(labelEl(pos.x, pos.y, text));
      }
    };

    // Inner ring slices
    for (const slice of innerSlices) {
      const startDeg = slice.angle - slice.span / 2;
      const endDeg = slice.angle + slice.span / 2;
      const isDisabled = slice.kind === 'remove' && !target.exists;
      const isActive =
        highlight.kind === 'inner' && highlight.sliceIndex === slice.index;
      const isExpanded =
        slice.kind === 'category' && expandedSliceIndex === slice.index;

      const classes: string[] = [];
      if (slice.kind === 'remove') classes.push('remove');
      if (slice.kind === 'more') classes.push('action');
      if (isDisabled) classes.push('disabled');
      else if (isActive) {
        classes.push('active');
        // Pointing at a category only opens its folders; keep it light.
        if (slice.kind === 'category') classes.push('soft');
      } else if (isExpanded) classes.push('expanded');

      const g = segment(classes, slice.angle);
      g.appendChild(
        svgEl('path', {
          class: 'slice',
          d: sectorPath(
            cx,
            cy,
            DEAD_ZONE,
            INNER_OUTER,
            startDeg,
            endDeg,
            SLICE_INSET,
          ),
        }),
      );

      const labelPos = polar(
        cx,
        cy,
        (DEAD_ZONE + INNER_OUTER) / 2,
        slice.angle,
      );
      const icon: IconName | undefined =
        slice.kind === 'remove'
          ? 'trash'
          : slice.kind === 'more'
            ? 'dots'
            : undefined;
      fillSegment(g, labelPos, truncateLabel(sliceLabel(slice), 8), icon);

      // Category membership indicator dot
      if (
        slice.kind === 'category' &&
        slice.folders.some((f) => memberSet.has(f.id))
      ) {
        const dotPos = polar(cx, cy, INNER_OUTER - 12, slice.angle);
        g.appendChild(
          svgEl('circle', { class: 'dot', cx: dotPos.x, cy: dotPos.y, r: 3 }),
        );
      }
    }

    // Outer arc for the expanded category
    let ratingHostKey: string | null = null;
    const outerEnter = expandedSliceIndex !== renderedExpanded;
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
          const isMember =
            cell.kind === 'folder' && memberSet.has(cell.folderId);

          const classes: string[] = [];
          if (cell.kind === 'new' || cell.kind === 'more') {
            classes.push('action');
          }
          if (isMember) classes.push('member');
          if (isActive) classes.push('active');
          else if (isLocked) classes.push('expanded');
          if (outerEnter) classes.push('enter');

          const g = segment(classes, cellAngle);
          g.appendChild(
            svgEl('path', {
              class: 'slice',
              d: sectorPath(
                cx,
                cy,
                OUTER_INNER,
                OUTER_OUTER,
                startDeg,
                endDeg,
                SLICE_INSET,
              ),
            }),
          );

          const labelPos = polar(
            cx,
            cy,
            (OUTER_INNER + OUTER_OUTER) / 2,
            cellAngle,
          );
          const icon: IconName | undefined =
            cell.kind === 'new'
              ? 'plus'
              : cell.kind === 'more'
                ? 'dots'
                : undefined;
          fillSegment(g, labelPos, truncateLabel(cellLabel(cell), 9), icon);

          if (isMember) {
            const checkPos = polar(cx, cy, OUTER_OUTER - 13, cellAngle);
            const check = svgEl('text', {
              class: 'check',
              x: checkPos.x,
              y: checkPos.y,
            });
            check.textContent = '✓';
            g.appendChild(check);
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
            ratingHostKey = `${ratingHost.sliceIndex}:${ratingHost.cellIndex}`;
            const ratingEnter = ratingHostKey !== renderedRatingHost;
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

              const classes: string[] = [];
              if (isRatingActive) classes.push('active');
              else if (isFilled) classes.push('rated');
              if (ratingEnter) classes.push('enter');

              const g = segment(classes, ratingAngle);
              g.appendChild(
                svgEl('path', {
                  class: 'slice',
                  d: sectorPath(
                    cx,
                    cy,
                    RATING_INNER,
                    RATING_OUTER,
                    startDeg,
                    endDeg,
                    SLICE_INSET,
                  ),
                }),
              );

              const labelPos = polar(
                cx,
                cy,
                (RATING_INNER + RATING_OUTER) / 2,
                ratingAngle,
              );
              g.appendChild(
                labelEl(
                  labelPos.x,
                  labelPos.y,
                  t('rating.short', { count: value }),
                ),
              );
            });
          }
        }
      }
    }
    renderedExpanded = expandedSliceIndex;
    renderedRatingHost = ratingHostKey;

    // Center dead zone: releasing here cancels.
    svg.appendChild(
      svgEl('circle', {
        class: 'center-circle',
        cx,
        cy,
        r: DEAD_ZONE - SLICE_INSET,
      }),
    );
    svg.appendChild(iconEl('close', cx, cy, 16, 'center-icon'));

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
    return (
      buildOuterCells(slice.folders)[highlight.cellIndex]?.kind === 'folder'
    );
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
          // Releasing without moving cancels the menu.
          close();
          return;
        }
      }
      updatePointer(point);
      activateHighlight(false);
    },
    close,
  };
}
