<script lang="ts">
  // 24px 선 아이콘
  let { name, size = 24 }: { name: string; size?: number } = $props();
  const P: Record<string, string> = {
    home: 'M4 11 12 4l8 7v8a1 1 0 0 1-1 1h-4v-6h-6v6H5a1 1 0 0 1-1-1z',
    workshop: 'M14.5 4.5a4 4 0 0 0-5.2 5.2L4 15v5h5l5.3-5.3a4 4 0 0 0 5.2-5.2l-2.7 2.7-2.6-.6-.6-2.6z',
    market: 'M4 19V9M10 19V5M16 19v-7M22 19H2',
    vault: 'M3 7l9-4 9 4v10l-9 4-9-4zM3 7l9 4 9-4M12 11v10',
    settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-2.9 1.2V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-2.9-1.2l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1A1.7 1.7 0 0 0 3 15H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.2-2.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1A1.7 1.7 0 0 0 9 4.6V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 2.9 1.2l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1A1.7 1.7 0 0 0 21 9h.1a2 2 0 1 1 0 4H21a1.7 1.7 0 0 0-1.6 2z',
    rank: 'M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0zM7 6H4v2a3 3 0 0 0 3 3M17 6h3v2a3 3 0 0 1-3 3',
    bolt: 'M13 2 4 14h7l-1 8 9-12h-7z',
    driver: 'M14 4l6 6-3 3-6-6zM11 7l-8 8 2 2 2 2 8-8M5 17l-2 4 4-2',
    lock: 'M6 11h12v9H6zM8 11V7a4 4 0 0 1 8 0v4',
    back: 'M15 5l-7 7 7 7',
    chev: 'M9 5l7 7-7 7',
    star: 'M12 3l2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9z',
    offline: 'M2 8.8a15 15 0 0 1 4-2.6M22 8.8a15 15 0 0 0-11-3.6M5 12.5a10 10 0 0 1 5-2.4M19 12.5a10 10 0 0 0-2.2-1.6M8.5 16.1a5 5 0 0 1 7 0M12 20h.01M3 3l18 18',
    check: 'M5 12l5 5L20 7',
    x: 'M6 6l12 12M18 6 6 18',
    box: 'M4 6h16v13H4zM4 6l2-3h12l2 3M9 11h6',
    clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2',
    flame: 'M12 3c1 4 5 5 5 10a5 5 0 0 1-10 0c0-3 2-4 2-7 1 1 2 2 3 3 0-2 0-4 0-6z',
    share: 'M12 3v12M7 8l5-5 5 5M5 13v7h14v-7',
  };
</script>

<svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <path d={P[name] ?? ''} />
</svg>
