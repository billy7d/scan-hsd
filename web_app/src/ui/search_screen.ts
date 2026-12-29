import { formatIsoVn } from '../core/date_parser.ts';
import { InventoryCache } from '../core/inventory_cache.ts';
import type { ExpiryFilter } from '../core/models.ts';
import { createSyncStatus, createTopbar, daysLeftText, el, expiryClass } from './helpers.ts';

export interface SearchOptions {
  initialFilter?: ExpiryFilter;
  autofocus?: boolean;
  onBack: () => void;
  onScanRead: () => void;
  onOpenProduct: (productKey: string) => void;
  onAuthExpired: () => void;
}

export function renderSearchScreen(opts: SearchOptions): { el: HTMLElement; cleanup: () => void } {
  const cache = InventoryCache.instance;
  let filter: ExpiryFilter = opts.initialFilter ?? 'all';

  const screen = el('div', { class: 'screen' });
  const searchInput = el('input', {
    class: 'topbar-search',
    type: 'search',
    placeholder: 'Tên sản phẩm (gần đúng) hoặc mã',
  }) as HTMLInputElement;
  const clearBtn = el('button', { class: 'icon-btn', type: 'button', style: 'display: none;', 'aria-label': 'Xoá' }, '✕');
  const scanBtn = el('button', { class: 'icon-btn', type: 'button', title: 'Quét mã để đọc' }, '⌕');

  clearBtn.addEventListener('click', () => {
    searchInput.value = '';
    clearBtn.style.display = 'none';
    renderList();
    searchInput.focus();
  });
  scanBtn.addEventListener('click', opts.onScanRead);

  screen.appendChild(createTopbar({ onBack: opts.onBack, searchEl: searchInput, actions: [clearBtn, scanBtn] }));

  const filters: { id: ExpiryFilter; label: string }[] = [
    { id: 'all', label: 'Tất cả' },
    { id: 'near', label: '≤ 90 ngày' },
    { id: 'expired', label: 'Hết hạn' },
    { id: 'outOfStock', label: 'SL = 0' },
  ];
  const seg = el('div', { class: 'segmented' });
  const segBtns = new Map<ExpiryFilter, HTMLButtonElement>();
  for (const f of filters) {
    const b = el('button', { type: 'button', class: filter === f.id ? 'active' : '' }, f.label) as HTMLButtonElement;
    b.addEventListener('click', () => {
      filter = f.id;
      for (const [id, btn] of segBtns.entries()) btn.className = id === filter ? 'active' : '';
      renderList();
    });
    segBtns.set(f.id, b);
    seg.appendChild(b);
  }

  const syncEl = createSyncStatus(opts.onAuthExpired);
  const listEl = el('div', { class: 'flex-1' });

  screen.append(
    el('div', { style: 'padding: 10px 12px 0;' }, seg),
    el('div', { class: 'sync-bar-row' }, syncEl),
    listEl,
  );

  const renderList = () => {
    listEl.innerHTML = '';
    const q = searchInput.value;
    clearBtn.style.display = q ? 'inline-flex' : 'none';
    const now = new Date();
    const results = cache.search(q, { filter, limit: q.trim() ? 30 : 1000, now });
    if (results.length === 0) {
      listEl.appendChild(el('div', { class: 'empty-state' }, 'Không tìm thấy sản phẩm'));
      return;
    }
    for (const s of results) {
      const n = s.nearest;
      const out = s.isOutOfStock;
      const cls = out ? 'oos' : n && n.qty > 0 ? expiryClass(n.hsd, now) : '';
      const subLines = [`${s.summaryText} · ${s.rows.length} date`];
      if (n) subLines.push(`Gần nhất ${formatIsoVn(n.hsd)} (${daysLeftText(n.hsd, now)})`);
      const tile = el(
        'button',
        { class: cls ? `summary-tile ${cls}` : 'summary-tile', type: 'button' },
        el(
          'div',
          { class: 'flex-1' },
          el('div', { class: 'summary-tile-title' }, s.product.name),
          el('div', { class: 'summary-tile-sub', style: 'white-space: pre-line;' }, subLines.join('\n')),
        ),
        el('span', { style: 'font-size: 20px; opacity: 0.7;' }, '›'),
      );
      tile.addEventListener('click', () => opts.onOpenProduct(s.key));
      listEl.appendChild(tile);
    }
  };

  searchInput.addEventListener('input', renderList);
  renderList();
  cache.refreshIfStale().catch(() => {});
  const unsub = cache.subscribe(renderList);
  if (opts.autofocus) setTimeout(() => searchInput.focus(), 60);

  return {
    el: screen,
    cleanup: () => {
      unsub();
      const s = (syncEl as unknown as { _unsub?: () => void })._unsub;
      s?.();
    },
  };
}
