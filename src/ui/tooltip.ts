/**
 * One floating tooltip for every [data-tip] element inside `root`. It is positioned in
 * the viewport, so the panel's scroll area cannot clip it. It appears on hover after a
 * short delay and immediately on keyboard focus. It is supplementary: every control also
 * has a visible or ARIA label.
 */
export function installTooltips(root: HTMLElement): void {
  const tip = document.createElement('div');
  tip.className = 'tooltip';
  tip.setAttribute('aria-hidden', 'true');
  document.body.appendChild(tip);

  let timer = 0;
  let current: HTMLElement | null = null;

  const show = (el: HTMLElement) => {
    const text = el.dataset.tip;
    if (!text) return;
    current = el;
    tip.textContent = text;
    tip.classList.add('show');
    const r = el.getBoundingClientRect();
    const t = tip.getBoundingClientRect();
    const margin = 8;
    let left = r.left + r.width / 2 - t.width / 2;
    left = Math.max(margin, Math.min(window.innerWidth - t.width - margin, left));
    let top = r.bottom + 6;
    if (top + t.height > window.innerHeight - margin) top = r.top - t.height - 6;
    tip.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
  };
  const hide = () => {
    clearTimeout(timer);
    current = null;
    tip.classList.remove('show');
  };

  root.addEventListener('pointerover', (e) => {
    if ((e as PointerEvent).pointerType === 'touch') return;
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-tip]');
    if (!el || el === current) return;
    clearTimeout(timer);
    timer = window.setTimeout(() => show(el), current ? 0 : 450);
  });
  root.addEventListener('pointerout', (e) => {
    const to = (e as PointerEvent).relatedTarget as HTMLElement | null;
    if (to && current && current.contains(to)) return;
    hide();
  });
  root.addEventListener('focusin', (e) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-tip]');
    if (el && el.matches(':focus-visible')) show(el);
  });
  root.addEventListener('focusout', hide);
  root.addEventListener('pointerdown', hide);
  window.addEventListener('scroll', hide, true);
}
