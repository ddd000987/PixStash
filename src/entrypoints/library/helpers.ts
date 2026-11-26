import type { Language } from '../../lib/i18n';
import type { Item } from '../../lib/types';

export function pixivUrl(item: Item): string {
  if (item.type === 'user') {
    return `https://www.pixiv.net/users/${item.pixivId}`;
  }
  if (item.type === 'image') {
    return `https://www.pixiv.net/artworks/${item.pixivId}#${item.page + 1}`;
  }
  return `https://www.pixiv.net/artworks/${item.pixivId}`;
}

export function pixivAuthorUrl(userId: string): string {
  return `https://www.pixiv.net/users/${userId}`;
}

export function remoteThumbUrl(item: Item): string {
  return item.type === 'user' ? item.snapshot.avatarUrl : item.snapshot.thumbUrl;
}

export function isItemR18(item: Item): boolean {
  return item.type !== 'user' && item.snapshot.xRestrict > 0;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 KB';
  const kb = bytes / 1024;
  if (kb < 1024) {
    return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  }
  const mb = kb / 1024;
  if (mb < 1024) {
    return `${mb < 10 ? mb.toFixed(2) : mb.toFixed(1)} MB`;
  }
  const gb = mb / 1024;
  return `${gb.toFixed(2)} GB`;
}

export function formatDate(value: string | number, lang: Language): string {
  const date = typeof value === 'number' ? new Date(value) : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  try {
    return new Intl.DateTimeFormat(lang, {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(date);
  } catch {
    return date.toLocaleString();
  }
}
