// Original 16px line icons (stroke uses currentColor).
const svg = (body: string) =>
  `<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;

export const icons = {
  pause: svg('<rect x="4" y="3.25" width="2.6" height="9.5" rx="1" fill="currentColor" stroke="none"/><rect x="9.4" y="3.25" width="2.6" height="9.5" rx="1" fill="currentColor" stroke="none"/>'),
  play: svg('<path d="M5 3.4v9.2a.6.6 0 0 0 .9.5l7.3-4.6a.6.6 0 0 0 0-1L5.9 2.9a.6.6 0 0 0-.9.5z" fill="currentColor" stroke="none"/>'),
  sparkle: svg('<path d="M6.5 2.2l1.1 3.2 3.2 1.1-3.2 1.1-1.1 3.2-1.1-3.2-3.2-1.1 3.2-1.1z" fill="currentColor" stroke="none"/><path d="M12 9.4l.55 1.55 1.55.55-1.55.55L12 13.6l-.55-1.55-1.55-.55 1.55-.55z" fill="currentColor" stroke="none"/>'),
  camera: svg('<path d="M2.5 5.6A1.6 1.6 0 0 1 4.1 4h1.3l1-1.4h3.2l1 1.4h1.3a1.6 1.6 0 0 1 1.6 1.6v5.6a1.6 1.6 0 0 1-1.6 1.6H4.1a1.6 1.6 0 0 1-1.6-1.6z"/><circle cx="8" cy="8.3" r="2.3"/>'),
  chevronDown: svg('<path d="M4.5 6.25 8 9.75l3.5-3.5"/>'),
  chevronRight: svg('<path d="M6.25 4.5 9.75 8l-3.5 3.5"/>'),
  download: svg('<path d="M8 2.75v7.5M5 7.5 8 10.5l3-3"/><path d="M3 12.75h10"/>'),
  shading: svg('<circle cx="8" cy="8" r="5.25"/><path d="M8 2.75a5.25 5.25 0 0 1 0 10.5z" fill="currentColor" stroke="none"/>'),
  bloom: svg('<circle cx="8" cy="8" r="2.4" fill="currentColor" stroke="none"/><circle cx="8" cy="8" r="5.3" opacity=".55"/>'),
  sunrays: svg('<circle cx="8" cy="8" r="2.2"/><path d="M8 1.75v1.6M8 12.65v1.6M1.75 8h1.6M12.65 8h1.6M3.6 3.6l1.1 1.1M11.3 11.3l1.1 1.1M3.6 12.4l1.1-1.1M11.3 4.7l1.1-1.1"/>'),
};
