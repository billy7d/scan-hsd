import { InventoryCache } from '../core/inventory_cache.ts';
import { createSyncStatus, createTopbar, el } from './helpers.ts';

export interface StockListOptions {
  onBack: () => void;
  onOpenProduct: (productKey: string) => void;
  onAuthExpired: () => void;
}

export function renderStockListScreen(opts: StockListOptions): { el: HTMLElement; cleanup: () => void } {
  const cache = InventoryCache.instance;
  const screen = el('div', { class: 'screen' });
  const syncEl = createSyncStatus(opts.onAuthExpired);
  screen.appendChild(createTopbar({ title: 'Dsach tồn kho', onBack: opts.onBack, actions: [syncEl] }));

  screen.appendChild(
    el(
      'div',
      { class: 'stock-row header' },
      el('div', { class: 'stock-stt' }, 'STT'),
      el('div', { class: 'stock-name' }, 'Tên sản phẩm'),
      el('div', { class: 'stock-qty' }, 'Số lượng'),
    ),
  );

  const listEl = el('div', { class: 'flex-1' });
  screen.appendChild(listEl);

  const render = () => {
    listEl.innerHTML = '';
    const lines = cache.stockList();
    if (lines.length === 0) {
      listEl.appendChild(
        el('div', { class: 'empty-state' }, cache.refreshing ? 'Đang tải từ kho…' : 'Chưa có sản phẩm'),
      );
      return;
    }
    lines.forEach((line, idx) => {
      const row = el(
        'button',
        { class: 'stock-row', type: 'button' },
        el('div', { class: 'stock-stt' }, String(idx + 1)),
        el('div', { class: 'stock-name' }, line.label),
        el('div', { class: 'stock-qty' }, String(line.qty)),
      );
      row.addEventListener('click', () => opts.onOpenProduct(line.key));
      listEl.appendChild(row);
    });
  };

  render();
  const unsub = cache.subscribe(render);
  cache.refresh().catch(() => {});

  return {
    el: screen,
    cleanup: () => {
      unsub();
      const s = (syncEl as unknown as { _unsub?: () => void })._unsub;
      s?.();
    },
  };
}
