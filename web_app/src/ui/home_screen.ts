import { formatPrice, NEAR_EXPIRY_DAYS } from '../core/date_parser.ts';
import { InventoryCache } from '../core/inventory_cache.ts';
import { InvoiceStore, invoiceSubtotal, invoiceTotalQty } from '../core/invoice.ts';
import type { ExpiryFilter } from '../core/models.ts';
import { createSyncStatus, createTopbar, el } from './helpers.ts';

export interface HomeActions {
  onScan: (mode: 'write' | 'read') => void;
  onInvoices: () => void;
  onSearch: (opts?: { filter?: ExpiryFilter; autofocus?: boolean }) => void;
  onEntryNoBarcode: () => void;
  onStockList: () => void;
  onAuthExpired: () => void;
  getEmail: () => string;
}

export function renderHomeScreen(actions: HomeActions): { el: HTMLElement; cleanup: () => void } {
  const cache = InventoryCache.instance;
  const invStore = InvoiceStore.instance;
  const screen = el('div', { class: 'screen' });
  const syncEl = createSyncStatus(actions.onAuthExpired);
  screen.appendChild(createTopbar({ title: 'Kho ăn dặm', actions: [syncEl] }));

  const content = el('main', { class: 'content stack-16' });
  screen.appendChild(content);

  const authBox = el('div', { class: 'auth-pill' });

  const renderBody = () => {
    content.innerHTML = '';
    const near = cache.nearExpiry().length;
    const expired = cache.expired().length;
    const auto = invStore.activeAuto;
    const invCount = invStore.invoices.length;

    const writeBtn = el(
      'button',
      { class: 'big-btn', type: 'button' },
      el('span', { class: 'big-btn-icon' }, '＋'),
      el('span', { class: 'big-btn-label' }, 'GHI'),
      el('span', { class: 'big-btn-sub' }, 'Quét mã nhập hàng'),
    );
    writeBtn.addEventListener('click', () => actions.onScan('write'));

    const readBtn = el(
      'button',
      { class: 'big-btn read', type: 'button' },
      el('span', { class: 'big-btn-icon' }, '⌕'),
      el('span', { class: 'big-btn-label' }, 'ĐỌC'),
      el('span', { class: 'big-btn-sub' }, 'Quét mã tra cứu'),
    );
    readBtn.addEventListener('click', () => actions.onScan('read'));

    const invSub = auto
      ? `Đang gom: ${invoiceTotalQty(auto)} SP · ${formatPrice(invoiceSubtotal(auto))}`
      : invCount > 0
        ? `${invCount} hoá đơn chưa xuất`
        : 'Xuất hoá đơn / tạo thủ công';

    const invBtn = el(
      'button',
      { class: 'invoice-btn', type: 'button' },
      el('span', { style: 'font-size: 30px; line-height: 1;' }, '🧾'),
      el(
        'div',
        { class: 'flex-1' },
        el('div', { style: 'font-size: 19px; font-weight: 800;' }, 'HOÁ ĐƠN'),
        el('div', { style: 'font-size: 13px;' }, invSub),
      ),
      invCount > 0 ? el('span', { class: 'badge' }, String(invCount)) : null,
    );
    invBtn.addEventListener('click', actions.onInvoices);

    const searchBtn = el(
      'button',
      { class: 'search-trigger', type: 'button' },
      el('span', null, '🔎'),
      el('span', null, 'Đọc theo tên sản phẩm (gần đúng)'),
    );
    searchBtn.addEventListener('click', () => actions.onSearch({ autofocus: true }));

    const nearCard = el(
      'button',
      { class: 'count-card near', type: 'button' },
      el('div', { class: 'count-num' }, String(near)),
      el('div', { class: 'count-label' }, `Sắp hết hạn\n(≤ ${NEAR_EXPIRY_DAYS} ngày)`),
    );
    nearCard.style.whiteSpace = 'pre-line';
    nearCard.addEventListener('click', () => actions.onSearch({ filter: 'near' }));

    const expCard = el(
      'button',
      { class: 'count-card expired', type: 'button' },
      el('div', { class: 'count-num' }, String(expired)),
      el('div', { class: 'count-label' }, 'Đã hết hạn\n(còn hàng)'),
    );
    expCard.style.whiteSpace = 'pre-line';
    expCard.addEventListener('click', () => actions.onSearch({ filter: 'expired' }));

    const noBarcodeBtn = el(
      'button',
      { class: 'btn btn-outlined btn-full', type: 'button' },
      '✎ Ghi hàng không mã vạch',
    );
    noBarcodeBtn.addEventListener('click', actions.onEntryNoBarcode);

    const allBtn = el(
      'button',
      { class: 'btn btn-outlined btn-full', type: 'button' },
      `☰ Tất cả sản phẩm (${cache.products.length})`,
    );
    allBtn.addEventListener('click', () => actions.onSearch({ filter: 'all' }));

    const stockBtn = el(
      'button',
      { class: 'btn btn-outlined btn-full', type: 'button' },
      '▤ Dsach tồn kho',
    );
    stockBtn.addEventListener('click', actions.onStockList);

    const email = actions.getEmail();
    authBox.innerHTML = '';
    if (email) {
      authBox.appendChild(el('span', { style: 'overflow: hidden; text-overflow: ellipsis;' }, `🔒 ${email}`));
      if (!email.endsWith('@localhost')) {
        authBox.appendChild(
          el('a', { class: 'small-link', href: '/cdn-cgi/access/logout' }, 'Đăng xuất'),
        );
      }
    }

    content.appendChild(el('div', { class: 'big-grid' }, writeBtn, readBtn));
    content.appendChild(invBtn);
    content.appendChild(searchBtn);
    content.appendChild(el('div', { class: 'count-grid' }, nearCard, expCard));
    content.appendChild(el('div', { class: 'stack-8' }, noBarcodeBtn, allBtn, stockBtn));
    if (email) content.appendChild(authBox);
  };

  renderBody();
  const unsubCache = cache.subscribe(renderBody);
  const unsubInv = invStore.subscribe(renderBody);

  return {
    el: screen,
    cleanup: () => {
      unsubCache();
      unsubInv();
      const s = (syncEl as unknown as { _unsub?: () => void })._unsub;
      s?.();
    },
  };
}
