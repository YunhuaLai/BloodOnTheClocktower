// 线条图标，24×24。颜色跟着文字走（currentColor），粗细和大小在 base.css 的 .icon。
// index.html 里的页头和导航直接写着同样的图形，tests/site-nav.test.js 会对照。
const SHAPES = {
  home: '<path d="M4 11l8-7 8 7v9h-5v-6H9v6H4z"/>',
  wiki: '<path d="M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3zM5 17a3 3 0 0 1 3-3h11"/>',
  notes: '<path d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v5l3 3"/>',
  teams:
    '<path d="M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM3 20c0-3.5 2.5-6 6-6s6 2.5 6 6M16 4.5a3.5 3.5 0 0 1 0 6.5M17.5 14.5c2.2.8 3.5 2.8 3.5 5.5"/>',
  profile: '<path d="M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM5 21c0-4 3-6.5 7-6.5s7 2.5 7 6.5"/>',
  search: '<path d="M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM16 16l5 5"/>',
  create: '<path d="M12 5v14M5 12h14"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  join: '<path d="M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M4 12h16"/>',
  import: '<path d="M12 4v11M7.5 10.5L12 15l4.5-4.5M5 20h14"/>',
  next: '<path d="M10 7l5 5-5 5"/>',
  back: '<path d="M15 5l-7 7 7 7"/>',
  "eye-off":
    '<path d="M4 4l16 16M9.5 5.5A10 10 0 0 1 12 5c5 0 8.5 4 9.5 7a12 12 0 0 1-2.5 4M6.5 7.5A12 12 0 0 0 2.5 12c1 3 4.5 7 9.5 7a10 10 0 0 0 4-.8"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  down: '<path d="M7 10l5 5 5-5"/>',
  prev: '<path d="M14 7l-5 5 5 5"/>',
  more: '<path d="M5 12h.01M12 12h.01M19 12h.01" stroke-width="3.5"/>',
  minus: '<path d="M5 12h14"/>',
  arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  star: '<path d="M12 4l2.5 5.2 5.7.8-4.1 4 1 5.7-5.1-2.7-5.1 2.7 1-5.7-4.1-4 5.7-.8z"/>',
  share: '<path d="M12 15V4M8 8l4-4 4 4M6 12H5v8h14v-8h-1"/>',
  export: '<path d="M12 15V4M7.5 8.5L12 4l4.5 4.5M5 20h14"/>',
  delete: '<path d="M5 7h14M10 4h4M7 7l1 13h8l1-13M10 11v5M14 11v5"/>',
  undo: '<path d="M9 7L4 12l5 5M4 12h10a6 6 0 0 1 6 6"/>',
  redo: '<path d="M15 7l5 5-5 5M20 12H10a6 6 0 0 0-6 6"/>',
  hide: '<path d="M4 4l16 16M9.5 5.5A10 10 0 0 1 12 5c5 0 8.5 4 9.5 7a12 12 0 0 1-2.5 4M6.5 7.5A12 12 0 0 0 2.5 12c1 3 4.5 7 9.5 7a10 10 0 0 0 4-.8"/>',
  timer: '<path d="M12 7a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM12 11v3l2 1.5M9.5 3h5"/>',
  list: '<path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/>',
  swap: '<path d="M4 8h14M14 4l4 4-4 4M20 16H6M10 12l-4 4 4 4"/>',
  flag: '<path d="M6 21V4h11l-2 4 2 4H6"/>',
  archive: '<path d="M4 5h16v4H4zM6 9v11h12V9M10 13h4"/>',
  drop: '<path d="M12 4c3.6 4.2 5.5 6.9 5.5 9.8a5.5 5.5 0 0 1-11 0C6.5 10.9 8.4 8.2 12 4z"/>',
  calendar: '<path d="M4 6h16v14H4zM4 10h16M8 3v4M16 3v4"/>',
  // 外观：跟随系统是半明半暗的圆，浅色是太阳，深色是月亮。
  "theme-system": '<circle cx="12" cy="12" r="8.5"/><path d="M12 3.5a8.5 8.5 0 0 1 0 17z" fill="currentColor"/>',
  "theme-light":
    '<circle cx="12" cy="12" r="4"/><path d="M12 2.5V5M12 19v2.5M2.5 12H5M19 12h2.5M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M5.3 18.7l1.8-1.8M16.9 7.1l1.8-1.8"/>',
  "theme-dark": '<path d="M20 14.5A8.5 8.5 0 0 1 9.5 4 8.5 8.5 0 1 0 20 14.5z"/>',
};

/** attributes：加在 <svg> 上的其他属性，原样写进去。 */
export function icon(name, attributes = "") {
  return `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"${attributes && ` ${attributes}`}>${SHAPES[name]}</svg>`;
}
