export interface LayoutInput {
  width: number;
  minCardWidth: number;
  gap: number;
  metaHeight: number;
  count: number;
}

export interface GridLayout {
  columns: number;
  cardWidth: number;
  rowHeight: number;
  totalHeight: number;
  gap: number;
  count: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function computeLayout({
  width,
  minCardWidth,
  gap,
  metaHeight,
  count,
}: LayoutInput): GridLayout {
  const safeCount = Math.max(0, Math.floor(count));
  const safeGap = Math.max(0, gap);
  const safeMin = Math.max(1, minCardWidth);
  const safeWidth = Math.max(0, width);

  const columns =
    safeWidth > 0
      ? Math.max(1, Math.floor((safeWidth + safeGap) / (safeMin + safeGap)))
      : 1;

  const cardWidth =
    safeWidth > 0
      ? Math.max(1, (safeWidth - safeGap * (columns - 1)) / columns)
      : safeMin;

  const rowHeight = cardWidth + Math.max(0, metaHeight);
  const rows = safeCount > 0 ? Math.ceil(safeCount / columns) : 0;
  const totalHeight = rows > 0 ? rows * rowHeight + (rows - 1) * safeGap : 0;

  return {
    columns,
    cardWidth,
    rowHeight,
    totalHeight,
    gap: safeGap,
    count: safeCount,
  };
}

export function visibleRange(
  layout: GridLayout,
  scrollTop: number,
  viewportHeight: number,
  overscanRows: number,
): { start: number; end: number } {
  if (layout.count <= 0 || viewportHeight <= 0) {
    return { start: 0, end: 0 };
  }

  const stride = layout.rowHeight + layout.gap;
  if (stride <= 0) {
    return { start: 0, end: layout.count };
  }

  const clampedTop = Math.max(0, scrollTop);
  const firstVisibleRow = Math.floor(clampedTop / stride);
  const lastVisibleRow = Math.floor(
    Math.max(0, clampedTop + viewportHeight - 1) / stride,
  );

  const overscan = Math.max(0, Math.floor(overscanRows));
  const startRow = Math.max(0, firstVisibleRow - overscan);
  const endRow = lastVisibleRow + overscan;

  const start = Math.min(layout.count, startRow * layout.columns);
  const end = Math.min(layout.count, (endRow + 1) * layout.columns);

  return { start, end };
}

export function cardRect(layout: GridLayout, index: number): Rect {
  const row = Math.floor(index / layout.columns);
  const col = index % layout.columns;
  return {
    x: col * (layout.cardWidth + layout.gap),
    y: row * (layout.rowHeight + layout.gap),
    width: layout.cardWidth,
    height: layout.rowHeight,
  };
}

export function indicesInRect(
  layout: GridLayout,
  count: number,
  rect: Rect,
): number[] {
  const safeCount = Math.max(0, Math.floor(count));
  if (safeCount === 0) return [];

  const left = Math.min(rect.x, rect.x + rect.width);
  const right = Math.max(rect.x, rect.x + rect.width);
  const top = Math.min(rect.y, rect.y + rect.height);
  const bottom = Math.max(rect.y, rect.y + rect.height);

  if (right <= left || bottom <= top) return [];

  const rowStride = layout.rowHeight + layout.gap;
  const colStride = layout.cardWidth + layout.gap;
  if (rowStride <= 0 || colStride <= 0) return [];

  const totalRows = Math.ceil(safeCount / layout.columns);
  const minRow = Math.max(0, Math.floor(top / rowStride));
  const maxRow = Math.min(totalRows - 1, Math.floor(bottom / rowStride));
  const minCol = Math.max(0, Math.floor(left / colStride));
  const maxCol = Math.min(layout.columns - 1, Math.floor(right / colStride));

  const indices: number[] = [];
  for (let r = minRow; r <= maxRow; r++) {
    const cy = r * rowStride;
    if (cy >= bottom || cy + layout.rowHeight <= top) continue;

    const rowOffset = r * layout.columns;
    for (let c = minCol; c <= maxCol; c++) {
      const idx = rowOffset + c;
      if (idx >= safeCount) break;
      const cx = c * colStride;
      if (cx >= right || cx + layout.cardWidth <= left) continue;
      indices.push(idx);
    }
  }

  return indices;
}
