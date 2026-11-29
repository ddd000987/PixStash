import { describe, expect, it } from 'vitest';
import { groupFolders, toggleFolderSelection } from '../src/lib/radial/picker';
import {
  UNSORTED_FOLDER_ID,
  type Category,
  type Folder,
} from '../src/lib/types';

const categories: Category[] = [
  { id: 'c2', name: 'Artists', order: 2, createdAt: 1 },
  { id: 'c1', name: 'Themes', order: 1, createdAt: 1 },
  { id: 'c3', name: 'EmptyCat', order: 3, createdAt: 1 },
];

const folders: Folder[] = [
  { id: 'f-b', name: 'Beta', categoryId: null, order: 2, createdAt: 1 },
  {
    id: UNSORTED_FOLDER_ID,
    name: '',
    categoryId: null,
    order: 5,
    createdAt: 1,
  },
  { id: 'f-a', name: 'Alpha', categoryId: null, order: 1, createdAt: 1 },
  { id: 'f-t2', name: 'Sky', categoryId: 'c1', order: 2, createdAt: 1 },
  { id: 'f-t1', name: 'Ocean', categoryId: 'c1', order: 1, createdAt: 1 },
  { id: 'f-ar1', name: 'Favorites', categoryId: 'c2', order: 0, createdAt: 1 },
];

describe('groupFolders', () => {
  it('groups by category order, puts No category last with Unsorted first, and omits empty categories', () => {
    const groups = groupFolders(folders, categories, '', 'Unsorted');
    expect(groups).toEqual([
      {
        categoryId: 'c1',
        categoryName: 'Themes',
        folders: [
          { id: 'f-t1', name: 'Ocean', categoryId: 'c1' },
          { id: 'f-t2', name: 'Sky', categoryId: 'c1' },
        ],
      },
      {
        categoryId: 'c2',
        categoryName: 'Artists',
        folders: [{ id: 'f-ar1', name: 'Favorites', categoryId: 'c2' }],
      },
      {
        categoryId: null,
        categoryName: null,
        folders: [
          { id: UNSORTED_FOLDER_ID, name: 'Unsorted', categoryId: null },
          { id: 'f-a', name: 'Alpha', categoryId: null },
          { id: 'f-b', name: 'Beta', categoryId: null },
        ],
      },
    ]);
  });

  it('filters case-insensitively and hides categories with no matches', () => {
    const groups = groupFolders(folders, categories, '  sk  ', 'Unsorted');
    expect(groups).toEqual([
      {
        categoryId: 'c1',
        categoryName: 'Themes',
        folders: [{ id: 'f-t2', name: 'Sky', categoryId: 'c1' }],
      },
    ]);
  });

  it('matches the localized Unsorted label when Unsorted name is empty', () => {
    const groups = groupFolders(folders, categories, '未整理', '未整理');
    expect(groups).toEqual([
      {
        categoryId: null,
        categoryName: null,
        folders: [{ id: UNSORTED_FOLDER_ID, name: '未整理', categoryId: null }],
      },
    ]);
  });

  it('uses custom name for Unsorted when renamed', () => {
    const renamed = folders.map((f) =>
      f.id === UNSORTED_FOLDER_ID ? { ...f, name: 'Inbox' } : f,
    );
    const groups = groupFolders(renamed, categories, 'inbox', 'Unsorted');
    expect(groups).toEqual([
      {
        categoryId: null,
        categoryName: null,
        folders: [{ id: UNSORTED_FOLDER_ID, name: 'Inbox', categoryId: null }],
      },
    ]);
  });

  it('filters to a single category or No category when categoryFilter is set', () => {
    expect(groupFolders(folders, categories, '', 'Unsorted', 'c1')).toEqual([
      {
        categoryId: 'c1',
        categoryName: 'Themes',
        folders: [
          { id: 'f-t1', name: 'Ocean', categoryId: 'c1' },
          { id: 'f-t2', name: 'Sky', categoryId: 'c1' },
        ],
      },
    ]);

    expect(groupFolders(folders, categories, 'sk', 'Unsorted', 'c1')).toEqual([
      {
        categoryId: 'c1',
        categoryName: 'Themes',
        folders: [{ id: 'f-t2', name: 'Sky', categoryId: 'c1' }],
      },
    ]);

    expect(groupFolders(folders, categories, '', 'Unsorted', null)).toEqual([
      {
        categoryId: null,
        categoryName: null,
        folders: [
          { id: UNSORTED_FOLDER_ID, name: 'Unsorted', categoryId: null },
          { id: 'f-a', name: 'Alpha', categoryId: null },
          { id: 'f-b', name: 'Beta', categoryId: null },
        ],
      },
    ]);
  });
});

describe('toggleFolderSelection', () => {
  it('unchecks Unsorted when checking any other folder', () => {
    const checked = new Set<string>([UNSORTED_FOLDER_ID]);
    toggleFolderSelection(checked, 'f-a');
    expect([...checked]).toEqual(['f-a']);
  });

  it('unchecks all other folders when checking Unsorted', () => {
    const checked = new Set<string>(['f-a', 'f-b']);
    toggleFolderSelection(checked, UNSORTED_FOLDER_ID);
    expect([...checked]).toEqual([UNSORTED_FOLDER_ID]);
  });

  it('allows multiple non-Unsorted folders and unchecking individual folders', () => {
    const checked = new Set<string>(['f-a']);
    toggleFolderSelection(checked, 'f-b');
    expect([...checked].sort()).toEqual(['f-a', 'f-b']);

    toggleFolderSelection(checked, 'f-a');
    expect([...checked]).toEqual(['f-b']);

    toggleFolderSelection(checked, UNSORTED_FOLDER_ID);
    toggleFolderSelection(checked, UNSORTED_FOLDER_ID);
    expect([...checked]).toEqual([]);
  });
});
