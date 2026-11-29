<script lang="ts" module>
  export type IconName =
    | 'all'
    | 'inbox'
    | 'users'
    | 'star'
    | 'starFilled'
    | 'category'
    | 'categoryDashed'
    | 'categoryPlus'
    | 'folder'
    | 'folderPlus'
    | 'import'
    | 'link'
    | 'cloud'
    | 'more'
    | 'plus'
    | 'close'
    | 'search'
    | 'settings'
    | 'back'
    | 'chevronRight'
    | 'chevronLeft'
    | 'chevronDown'
    | 'check'
    | 'selectMode'
    | 'eyeOff'
    | 'refresh'
    | 'external'
    | 'trash'
    | 'alert'
    | 'image'
    | 'play'
    | 'pause'
    | 'pages'
    | 'bookmark'
    | 'lock'
    | 'sync'
    | 'filter'
    | 'sort'
    | 'sliders'
    | 'pin'
    | 'sidebar'
    | 'keyboard'
    | 'browser'
    | 'database'
    | 'reset'
    | 'menu';
</script>

<script lang="ts">
  let {
    name,
    size = 16,
    class: className = '',
  }: { name: IconName; size?: number; class?: string } = $props();
</script>

<svg
  class="icon {className}"
  width={size}
  height={size}
  viewBox="0 0 16 16"
  fill="none"
  stroke="currentColor"
  stroke-width="1.5"
  stroke-linecap="round"
  stroke-linejoin="round"
  aria-hidden="true"
  focusable="false"
>
  {#if name === 'all'}
    <rect x="2.2" y="2.2" width="4.6" height="4.6" rx="1" />
    <rect x="9.2" y="2.2" width="4.6" height="4.6" rx="1" />
    <rect x="2.2" y="9.2" width="4.6" height="4.6" rx="1" />
    <rect x="9.2" y="9.2" width="4.6" height="4.6" rx="1" />
  {:else if name === 'inbox'}
    <path d="M2.5 9.5 4 3.5h8l1.5 6v3A1.5 1.5 0 0 1 12 14H4a1.5 1.5 0 0 1-1.5-1.5v-3Z" />
    <path d="M2.5 9.5h3l1 1.75h3l1-1.75h3" />
  {:else if name === 'users'}
    <circle cx="6.2" cy="5.2" r="2.2" />
    <path d="M2 13.2c.4-2.1 2-3.4 4.2-3.4s3.8 1.3 4.2 3.4" />
    <circle cx="11.3" cy="5.8" r="1.6" />
    <path d="M11.3 9.8c1.4 0 2.5.9 2.9 2.4" />
  {:else if name === 'star'}
    <path d="M8 2.2 9.8 5.9l4 .6-2.9 2.8.7 4-3.6-1.9-3.6 1.9.7-4-2.9-2.8 4-.6L8 2.2Z" />
  {:else if name === 'starFilled'}
    <path
      d="M8 2.2 9.8 5.9l4 .6-2.9 2.8.7 4-3.6-1.9-3.6 1.9.7-4-2.9-2.8 4-.6L8 2.2Z"
      fill="currentColor"
    />
  {:else if name === 'category' || name === 'categoryDashed'}
    {@const dash = name === 'categoryDashed' ? '2 1.8' : undefined}
    <path d="M8 2.2 14 5.5 8 8.8 2 5.5 8 2.2Z" stroke-dasharray={dash} />
    <path d="M2 8.5 8 11.8 14 8.5" stroke-dasharray={dash} />
    <path d="M2 11.5 8 14.5 14 11.5" stroke-dasharray={dash} />
  {:else if name === 'categoryPlus'}
    <path d="M7 2.5 1.8 5.3 7 8.1l5.2-2.8L7 2.5Z" />
    <path d="M1.8 8.4 7 11.2l2-1.1" />
    <path d="M12.5 9v5M10 11.5h5" />
  {:else if name === 'folder' || name === 'folderPlus'}
    <path
      d="M2 4.5A1.5 1.5 0 0 1 3.5 3h2.8a1 1 0 0 1 .78.38l.84 1.04a1 1 0 0 0 .78.38h3.8A1.5 1.5 0 0 1 14 6.3v5.7a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 12V4.5Z"
    />
    {#if name === 'folderPlus'}
      <path d="M8 7.3v4M6 9.3h4" />
    {/if}
  {:else if name === 'import'}
    <path d="M8 2.5v7M5 6.8 8 9.8l3-3" />
    <path d="M2.5 10.5v1.8A1.2 1.2 0 0 0 3.7 13.5h8.6a1.2 1.2 0 0 0 1.2-1.2v-1.8" />
  {:else if name === 'link'}
    <path d="M6.7 8.7a3.3 3.3 0 0 0 5 .4l2-2a3.3 3.3 0 0 0-4.7-4.7l-1.1 1.1" />
    <path d="M9.3 7.3a3.3 3.3 0 0 0-5-.4l-2 2a3.3 3.3 0 0 0 4.7 4.7l1.1-1.1" />
  {:else if name === 'cloud'}
    <path d="M4.5 12.5h7.3a2.7 2.7 0 0 0 .4-5.37A3.8 3.8 0 0 0 5 6.3a2.8 2.8 0 0 0-.5 6.2Z" />
  {:else if name === 'more'}
    <circle cx="3.5" cy="8" r="0.9" fill="currentColor" stroke="none" />
    <circle cx="8" cy="8" r="0.9" fill="currentColor" stroke="none" />
    <circle cx="12.5" cy="8" r="0.9" fill="currentColor" stroke="none" />
  {:else if name === 'plus'}
    <path d="M8 3v10M3 8h10" />
  {:else if name === 'close'}
    <path d="m4 4 8 8M12 4l-8 8" />
  {:else if name === 'search'}
    <circle cx="7" cy="7" r="4.5" />
    <path d="m10.5 10.5 3 3" />
  {:else if name === 'settings'}
    <g transform="scale(0.6667)" stroke-width="2.25">
      <path
        d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"
      />
      <circle cx="12" cy="12" r="3" />
    </g>
  {:else if name === 'back'}
    <path d="M13 8H3M7 4 3 8l4 4" />
  {:else if name === 'chevronLeft'}
    <path d="m10 4-4 4 4 4" />
  {:else if name === 'chevronRight'}
    <path d="m6 4 4 4-4 4" />
  {:else if name === 'chevronDown'}
    <path d="m4 6 4 4 4-4" />
  {:else if name === 'check'}
    <path d="m3.5 8.2 3 3 6-6.4" stroke-width="2" />
  {:else if name === 'selectMode'}
    <rect x="2.5" y="2.5" width="11" height="11" rx="2.5" />
    <path d="m5.3 8.1 1.9 1.9 3.6-3.9" />
  {:else if name === 'eyeOff'}
    <path d="M2 8s2.2-4.2 6-4.2S14 8 14 8s-2.2 4.2-6 4.2S2 8 2 8Z" />
    <circle cx="8" cy="8" r="1.8" />
    <path d="m2.8 13.2 10.4-10.4" />
  {:else if name === 'refresh'}
    <path d="M13 3.5v3h-3" />
    <path d="M12.6 6.5A5 5 0 1 0 13 9" />
  {:else if name === 'external'}
    <path d="M9.5 2.5h4v4M13.5 2.5 8 8" />
    <path d="M12 9.5v3a1 1 0 0 1-1 1H3.5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h3" />
  {:else if name === 'trash'}
    <path d="M2.5 4.5h11M6.5 2.5h3M4 4.5l.6 8.1a1 1 0 0 0 1 .9h4.8a1 1 0 0 0 1-.9l.6-8.1" />
  {:else if name === 'alert'}
    <path d="M8 2.2 14.5 13.5h-13L8 2.2Z" />
    <path d="M8 6.5v3" />
    <circle cx="8" cy="11.4" r="0.6" fill="currentColor" stroke="none" />
  {:else if name === 'image'}
    <rect x="2" y="2.5" width="12" height="11" rx="1.5" />
    <circle cx="5.7" cy="6.2" r="1.2" />
    <path d="m2.5 12 3.6-3.6 2.4 2.4 1.8-1.8 3.2 3.2" />
  {:else if name === 'play'}
    <path d="M5 3.2v9.6L12.8 8 5 3.2Z" fill="currentColor" stroke="none" />
  {:else if name === 'pause'}
    <rect x="4" y="3" width="2.6" height="10" rx="0.6" fill="currentColor" stroke="none" />
    <rect x="9.4" y="3" width="2.6" height="10" rx="0.6" fill="currentColor" stroke="none" />
  {:else if name === 'pages'}
    <rect x="5" y="2.5" width="8.5" height="9" rx="1.2" />
    <path d="M3 5v7.3A1.2 1.2 0 0 0 4.2 13.5h6.3" />
  {:else if name === 'bookmark'}
    <path d="M4 2.5h8a1 1 0 0 1 1 1v10.5l-5-3-5 3V3.5a1 1 0 0 1 1-1Z" />
  {:else if name === 'lock'}
    <rect x="3.2" y="7" width="9.6" height="6.8" rx="1.5" />
    <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" />
  {:else if name === 'sync'}
    <path d="M13 2.8v3h-3" />
    <path d="M12.7 5.8A5.2 5.2 0 0 0 3.1 6.6" />
    <path d="M3 13.2v-3h3" />
    <path d="M3.3 10.2a5.2 5.2 0 0 0 9.6-.8" />
  {:else if name === 'filter'}
    <path d="M2.5 3.5h11L9.5 8.8v3.7l-3 1.5V8.8L2.5 3.5Z" />
  {:else if name === 'sort'}
    <path d="M5 2.5v11M2.5 11 5 13.5 7.5 11M11 13.5v-11M8.5 5 11 2.5 13.5 5" />
  {:else if name === 'sliders'}
    <path d="M2.5 4h6M11.5 4h2M2.5 8h2M7.5 8h6M2.5 12h7.5M12.5 12h1" />
    <circle cx="10" cy="4" r="1.5" />
    <circle cx="6" cy="8" r="1.5" />
    <circle cx="11.2" cy="12" r="1.5" />
  {:else if name === 'pin'}
    <path d="M6 2.5h4l-.7 4 2.7 2v1.5H4V8.5l2.7-2L6 2.5Z" />
    <path d="M8 10v3.5" />
  {:else if name === 'sidebar'}
    <rect x="2" y="2.5" width="12" height="11" rx="1.5" />
    <path d="M6 2.5v11" />
  {:else if name === 'keyboard'}
    <rect x="1.8" y="4" width="12.4" height="8" rx="1.5" />
    <path d="M4.5 6.7h.01M7 6.7h.01M9.5 6.7h.01M12 6.7h.01M5 9.4h6" />
  {:else if name === 'browser'}
    <rect x="2" y="2.5" width="12" height="11" rx="1.5" />
    <path d="M2 6h12M4.5 4.3h.01M6.5 4.3h.01" />
  {:else if name === 'database'}
    <ellipse cx="8" cy="4" rx="5.5" ry="2" />
    <path d="M2.5 4v8c0 1.1 2.5 2 5.5 2s5.5-.9 5.5-2V4M2.5 8c0 1.1 2.5 2 5.5 2s5.5-.9 5.5-2" />
  {:else if name === 'reset'}
    <path d="M2.5 8a5.5 5.5 0 1 0 1.8-4.1L2.5 5.5M2.5 2.5v3h3" />
  {:else if name === 'menu'}
    <path d="M2.5 4h11M2.5 8h11M2.5 12h11" />
  {/if}
</svg>

<style>
  .icon {
    display: block;
    flex-shrink: 0;
  }
</style>
