import { Api, AuthExpiredException, ConflictException } from '../core/api.ts';
import { formatIsoVn, formatPrice, parsePrice } from '../core/date_parser.ts';
import { InventoryCache, PackSizes } from '../core/inventory_cache.ts';
import { InvoiceStore } from '../core/invoice.ts';
import { productKey, type InventoryRow, type Product, type ProductSummary } from '../core/models.ts';
import {
  askNumber,
  attachPriceMask,
  confirmDialog,
  createQtyStepper,
  createSyncStatus,
  createTopbar,
  daysLeftText,
  el,
  expiryClass,
  formatMaybePrice,
  runWithProgress,
  showModal,
  showToast,
} from './helpers.ts';

export interface ProductScreenOptions {
  barcode?: string;
  productKey?: string;
  onBack: () => void;
  onOpenEntry: (opts: { barcode?: string; preset?: Product; le?: boolean }) => void;
  onAuthExpired: () => void;
}

const DEBOUNCE_MS = 1200;

export function renderProductScreen(opts: ProductScreenOptions): { el: HTMLElement; cleanup: () => void } {
  const cache = InventoryCache.instance;
  let key = opts.productKey ?? productKey(opts.barcode ?? '', '');
  let checking = false;
  let errorMsg: string | null = null;
  let disposed = false;

  const getBarcode = () => (key.startsWith('b:') ? key.slice(2) : '');

  // Trạng thái pending/sending gom theo row.id để không mất khi re-render.
  const pendingMap = new Map<string, number>();
  const sendingMap = new Map<string, number>();
  const timerMap = new Map<string, ReturnType<typeof setTimeout>>();

  const screen = el('div', { class: 'screen' });
  const editBtn = el('button', { class: 'icon-btn', type: 'button', title: 'Sửa tên / giá' }, '✎');
  const checkSpinner = el('span', { class: 'spinner', style: 'display: none; margin-right: 6px;' });
  const topbar = createTopbar({ title: 'Đọc dữ liệu', onBack: opts.onBack, actions: [checkSpinner, editBtn] });
  const content = el('main', { class: 'content has-bottom stack-12' });
  const bottomBar = el('div', { class: 'bottom-bar' });
  const bottomInner = el('div', { class: 'bottom-bar-inner' });
  bottomBar.appendChild(bottomInner);
  const syncEl = createSyncStatus(opts.onAuthExpired);

  screen.append(topbar, content, bottomBar);

  const onConflict = async () => {
    showToast('Dữ liệu vừa thay đổi, hãy kiểm tra lại', { error: true });
    await cache.refresh().catch(() => {});
    if (!disposed && getBarcode()) await revalidate(false);
  };

  const revalidate = async (announce = false) => {
    const bc = getBarcode();
    if (!bc) return;
    const hadCache = cache.byKey(key) !== null;
    checking = true;
    errorMsg = null;
    render();
    try {
      const res = await Api.lookup(bc);
      if (disposed) return;
      const changed = cache.applyLookup(bc, res);
      if (announce && changed && hadCache && res.found) {
        showToast('Đã cập nhật từ kho');
      }
    } catch (e) {
      if (disposed) return;
      if (e instanceof AuthExpiredException) {
        opts.onAuthExpired();
      } else if (hadCache) {
        showToast('Không kiểm tra được với kho — đang hiện dữ liệu trên máy');
      } else {
        errorMsg = e instanceof Error ? e.message : String(e);
      }
    } finally {
      if (!disposed) {
        checking = false;
        render();
      }
    }
  };

  const flushLot = (rowId: string, rowSnapshot: InventoryRow, silent = false) => {
    const p = pendingMap.get(rowId) ?? 0;
    const s = sendingMap.get(rowId) ?? 0;
    if (p === 0 || s !== 0) return;
    pendingMap.set(rowId, 0);
    sendingMap.set(rowId, p);
    if (!silent) render();
    void sendAdjust(rowSnapshot, p, silent);
  };

  const sendAdjust = async (row: InventoryRow, delta: number, silent: boolean) => {
    try {
      const res = await Api.adjust(row.id, { barcode: row.product.barcode, hsd: row.hsd, qty: row.qty }, delta);
      cache.patchRow(row.id, (x) => ({ ...x, qty: res.newQty ?? x.qty }));
      InvoiceStore.instance.recordAdjust(row, delta);
      sendingMap.set(row.id, 0);
      if (silent || disposed) return;
      const more = pendingMap.get(row.id) ?? 0;
      if (more !== 0) {
        const freshRow = cache.rows.find((r) => r.id === row.id) ?? { ...row, qty: res.newQty ?? row.qty };
        const t = setTimeout(() => flushLot(row.id, freshRow, false), 300);
        timerMap.set(row.id, t);
      } else if (res.newQty === 0) {
        const freshRow = cache.rows.find((r) => r.id === row.id);
        if (freshRow) await askDeleteEmpty(freshRow);
      }
      render();
    } catch (e) {
      sendingMap.set(row.id, 0);
      if (silent || disposed) return;
      if (e instanceof ConflictException) {
        pendingMap.set(row.id, 0);
        await onConflict();
      } else if (e instanceof AuthExpiredException) {
        opts.onAuthExpired();
      } else {
        showToast(`Chưa lưu được số lượng: ${e instanceof Error ? e.message : String(e)}`, { error: true });
        render();
      }
    }
  };

  const deleteMessage = (r: InventoryRow, question: string, keepHint = ''): string => {
    const warning = cache.byKey(key)?.lastDateWarning(r) ?? null;
    return warning ? `${question}\n\n${warning}${keepHint}` : question;
  };

  const askDeleteEmpty = async (r: InventoryRow) => {
    const del = await confirmDialog(
      'Hết date này',
      deleteMessage(
        r,
        `Date ${formatIsoVn(r.hsd)} còn 0. Xoá dòng này khỏi kho?`,
        '\n\nChọn "Giữ lại" để vẫn hiện trong danh sách với số lượng 0.',
      ),
      { confirm: 'Xoá', cancel: 'Giữ lại', danger: true },
    );
    if (del && !disposed) await deleteLot(r, false);
  };

  const deleteLot = async (r: InventoryRow, ask = true) => {
    if (ask) {
      const ok = await confirmDialog(
        'Xoá date',
        deleteMessage(r, `Xoá date ${formatIsoVn(r.hsd)} (${r.qty}) khỏi kho?`),
        { confirm: 'Xoá', danger: true },
      );
      if (!ok || disposed) return;
    }
    try {
      await Api.deleteLot(r.id, { barcode: r.product.barcode, hsd: r.hsd, qty: r.qty });
      cache.removeRow(r.id);
      showToast('Đã xoá date');
    } catch (e) {
      if (e instanceof ConflictException) await onConflict();
      else if (e instanceof AuthExpiredException) opts.onAuthExpired();
      else showToast(e instanceof Error ? e.message : String(e), { error: true });
    }
  };

  const openEditDate = async (r: InventoryRow) => {
    showModal((close) => {
      const input = el('input', { class: 'input', type: 'date', value: r.hsd }) as HTMLInputElement;
      const cancelBtn = el('button', { class: 'btn btn-text', type: 'button' }, 'Huỷ');
      const okBtn = el('button', { class: 'btn btn-primary', type: 'button' }, 'Lưu');
      cancelBtn.addEventListener('click', close);
      okBtn.addEventListener('click', async () => {
        const nextHsd = input.value;
        close();
        if (!nextHsd || nextHsd === r.hsd) return;
        const expect = { barcode: r.product.barcode, hsd: r.hsd, qty: r.qty };
        try {
          let res = await Api.updateLot(r.id, expect, { hsd: nextHsd });
          if (res.status === 'duplicate' && !disposed) {
            const ok = await confirmDialog(
              'Trùng date',
              `Đã có date ${formatIsoVn(nextHsd)} (${res.currentQty ?? 0}). Cộng ${r.qty} vào date đó?`,
              { confirm: 'Cộng dồn' },
            );
            if (!ok) return;
            res = await Api.updateLot(r.id, expect, { hsd: nextHsd, confirmMerge: true });
          }
          if (res.status === 'merged' && res.id) {
            cache.removeRow(r.id);
            cache.patchRow(res.id, (x) => ({ ...x, qty: res.newQty ?? x.qty }));
          } else {
            cache.patchRow(r.id, (x) => ({ ...x, hsd: nextHsd }));
          }
          cache.refresh().catch(() => {});
        } catch (e) {
          if (e instanceof ConflictException) await onConflict();
          else if (e instanceof AuthExpiredException) opts.onAuthExpired();
          else showToast(e instanceof Error ? e.message : String(e), { error: true });
        }
      });
      return el(
        'div',
        { class: 'modal-box', role: 'dialog', 'aria-modal': 'true' },
        el('h2', { class: 'modal-title' }, 'Sửa date (HSD)'),
        input,
        el('div', { class: 'modal-actions' }, cancelBtn, okBtn),
      );
    });
  };

  const openPackDialog = async (r: InventoryRow) => {
    if ((pendingMap.get(r.id) ?? 0) !== 0 || (sendingMap.get(r.id) ?? 0) !== 0) {
      return showToast('Đợi lưu xong số lượng rồi mở lốc');
    }
    const s = cache.byKey(key);
    const remembered = PackSizes.instance.get(key);
    const curPriceLe = s?.priceLe ?? 0;

    showModal((close) => {
      let count = 1;
      const perInput = el('input', {
        class: 'input',
        type: 'text',
        inputmode: 'numeric',
        value: remembered ? String(remembered) : '',
        placeholder: 'Ví dụ: 4 hoặc 6',
      }) as HTMLInputElement;
      const perErr = el('div', { class: 'helper error' });
      const priceLeInput = el('input', {
        class: 'input',
        type: 'text',
        inputmode: 'numeric',
        value: formatMaybePrice(curPriceLe),
        placeholder: '0',
      }) as HTMLInputElement;
      attachPriceMask(priceLeInput);
      const preview = el('div', { style: 'font-weight: 700; margin-top: 8px;' });
      const updatePreview = () => {
        const per = Number.parseInt(perInput.value.replace(/[^\d]/g, ''), 10);
        if (Number.isFinite(per) && per >= 1 && per <= 1000) {
          preview.textContent = `Lốc: ${r.qty} → ${r.qty - count}  ·  Lẻ: +${count * per}`;
          perErr.textContent = '';
        } else {
          preview.textContent = '';
        }
      };
      perInput.addEventListener('input', updatePreview);
      const stepper = createQtyStepper(count, (v) => {
        count = v;
        updatePreview();
      }, { min: 1, max: Math.max(1, r.qty) });
      updatePreview();

      const cancelBtn = el('button', { class: 'btn btn-text', type: 'button' }, 'Huỷ');
      const okBtn = el('button', { class: 'btn btn-primary', type: 'button' }, 'Mở lốc');
      cancelBtn.addEventListener('click', close);
      okBtn.addEventListener('click', async () => {
        const per = Number.parseInt(perInput.value.replace(/[^\d]/g, ''), 10);
        if (!Number.isFinite(per) || per < 1 || per > 1000) {
          perErr.textContent = 'Nhập số hộp (1–1000)';
          return;
        }
        const priceLe = parsePrice(priceLeInput.value);
        close();
        try {
          const res = await runWithProgress('Đang mở lốc…', () =>
            Api.openPack(r.id, { barcode: r.product.barcode, hsd: r.hsd, qty: r.qty }, { perPack: per, count, priceLe }),
          );
          PackSizes.instance.set(key, per);
          cache.patchRow(r.id, (x) => ({ ...x, qty: res.newQty ?? x.qty }));
          if (res.leId && cache.rows.some((x) => x.id === res.leId)) {
            cache.patchRow(res.leId, (x) => ({ ...x, qty: res.leQty ?? x.qty }));
          } else if (res.leId) {
            cache.addRows([
              {
                id: res.leId,
                product: { barcode: r.product.barcode, name: r.product.name, price: priceLe > 0 ? priceLe : curPriceLe },
                hsd: r.hsd,
                qty: res.leQty ?? 0,
                le: true,
              },
            ]);
          }
          showToast(`Đã mở ${count} lốc → +${count * per} lẻ (date ${formatIsoVn(r.hsd)})`);
          cache.refresh().catch(() => {});
        } catch (e) {
          if (e instanceof ConflictException) await onConflict();
          else if (e instanceof AuthExpiredException) opts.onAuthExpired();
          else showToast(e instanceof Error ? e.message : String(e), { error: true });
        }
      });

      return el(
        'div',
        { class: 'modal-box stack-12', role: 'dialog', 'aria-modal': 'true' },
        el('h2', { class: 'modal-title', style: 'margin: 0;' }, 'Mở lốc → bán lẻ'),
        el('div', null, `Date ${formatIsoVn(r.hsd)} · đang có ${r.qty} lốc`),
        el('div', { class: 'row' }, el('span', { class: 'flex-1' }, 'Số lốc mở'), stepper.root),
        el('div', { class: 'field' }, el('label', null, '1 lốc = mấy hộp?'), perInput, perErr),
        el(
          'div',
          { class: 'field' },
          el('label', null, 'Giá bán lẻ (1 hộp) · ₫'),
          priceLeInput,
          el('div', { class: 'helper' }, curPriceLe > 0 ? 'Đổi giá → áp dụng mọi date hàng lẻ' : 'Chưa có giá lẻ — nhập một lần'),
        ),
        preview,
        el('div', { class: 'modal-actions' }, cancelBtn, okBtn),
      );
    });
  };

  const openLotMenu = (r: InventoryRow, shown: number) => {
    showModal((close) => {
      const list = el('div', { class: 'menu-list' });
      if (!r.le && shown > 0) {
        const b = el('button', { class: 'menu-item', type: 'button' }, '📦 Mở lốc → bán lẻ');
        b.addEventListener('click', () => {
          close();
          void openPackDialog(r);
        });
        list.appendChild(b);
      }
      const dateBtn = el('button', { class: 'menu-item', type: 'button' }, '📅 Sửa date');
      dateBtn.addEventListener('click', () => {
        close();
        void openEditDate(r);
      });
      const delBtn = el('button', { class: 'menu-item danger', type: 'button' }, '🗑 Xoá date này');
      delBtn.addEventListener('click', () => {
        close();
        void deleteLot(r, true);
      });
      list.append(dateBtn, delBtn);
      const cancelBtn = el('button', { class: 'btn btn-text', type: 'button' }, 'Đóng');
      cancelBtn.addEventListener('click', close);
      return el(
        'div',
        { class: 'modal-box', role: 'dialog', 'aria-modal': 'true' },
        el('h2', { class: 'modal-title' }, `Date ${formatIsoVn(r.hsd)}${r.le ? ' (Lẻ)' : ''}`),
        list,
        el('div', { class: 'modal-actions' }, cancelBtn),
      );
    });
  };

  const openEditProduct = (s: ProductSummary) => {
    const p = s.product;
    showModal((close) => {
      const nameInput = el('input', { class: 'input', type: 'text', value: p.name }) as HTMLInputElement;
      const priceInput = el('input', {
        class: 'input',
        type: 'text',
        inputmode: 'numeric',
        value: formatMaybePrice(p.price),
      }) as HTMLInputElement;
      attachPriceMask(priceInput);
      const priceLeInput = el('input', {
        class: 'input',
        type: 'text',
        inputmode: 'numeric',
        value: formatMaybePrice(s.priceLe),
      }) as HTMLInputElement;
      attachPriceMask(priceLeInput);

      const cancelBtn = el('button', { class: 'btn btn-text', type: 'button' }, 'Huỷ');
      const okBtn = el('button', { class: 'btn btn-primary', type: 'button' }, 'Lưu');
      cancelBtn.addEventListener('click', close);
      okBtn.addEventListener('click', async () => {
        const nextName = nameInput.value.trim();
        if (!nextName) return;
        const updated: Product = { barcode: p.barcode, name: nextName, price: parsePrice(priceInput.value) };
        const nextPriceLe = s.hasLe ? parsePrice(priceLeInput.value) : null;
        close();
        try {
          const res = await runWithProgress('Đang lưu…', () => Api.updateProduct(p, updated, nextPriceLe));
          if (res.status === 'notFound') throw new ConflictException('notFound');
          if (!p.barcode) key = productKey('', updated.name);
          await cache.refresh();
          showToast(`Đã sửa ${res.rowsChanged ?? 0} date`);
        } catch (e) {
          if (e instanceof ConflictException) await onConflict();
          else if (e instanceof AuthExpiredException) opts.onAuthExpired();
          else showToast(e instanceof Error ? e.message : String(e), { error: true });
        }
      });

      return el(
        'div',
        { class: 'modal-box stack-12', role: 'dialog', 'aria-modal': 'true' },
        el('h2', { class: 'modal-title', style: 'margin: 0;' }, 'Sửa sản phẩm'),
        el('div', { class: 'helper' }, 'Áp dụng cho mọi date của sản phẩm này.'),
        el('div', { class: 'field' }, el('label', null, 'Tên sản phẩm'), nameInput),
        el('div', { class: 'field' }, el('label', null, s.hasLe ? 'Giá bán lốc · ₫' : 'Giá bán · ₫'), priceInput),
        s.hasLe ? el('div', { class: 'field' }, el('label', null, 'Giá bán lẻ (1 hộp) · ₫'), priceLeInput) : null,
        el('div', { class: 'modal-actions' }, cancelBtn, okBtn),
      );
    });
  };

  const buildLotCard = (r: InventoryRow, now: Date): HTMLElement => {
    const pending = pendingMap.get(r.id) ?? 0;
    const sending = sendingMap.get(r.id) ?? 0;
    const shown = r.qty + sending + pending;
    const busy = pending !== 0 || sending !== 0;
    const cls = expiryClass(r.hsd, now);

    const change = (delta: number) => {
      const curShown = r.qty + (sendingMap.get(r.id) ?? 0) + (pendingMap.get(r.id) ?? 0);
      const target = Math.max(0, curShown + delta);
      const d = target - curShown;
      if (d === 0) return;
      try {
        navigator.vibrate?.(12);
      } catch {
        // Bỏ qua.
      }
      pendingMap.set(r.id, (pendingMap.get(r.id) ?? 0) + d);
      const prevTimer = timerMap.get(r.id);
      if (prevTimer) clearTimeout(prevTimer);
      const freshRow = cache.rows.find((x) => x.id === r.id) ?? r;
      timerMap.set(
        r.id,
        setTimeout(() => flushLot(r.id, freshRow, false), DEBOUNCE_MS),
      );
      render();
    };

    const qtyBtn = el(
      'button',
      { class: 'lot-qty-btn', type: 'button', title: 'Chạm để nhập số lượng chính xác' },
      el('div', { class: 'lot-qty' }, String(shown)),
      el('div', { class: 'lot-qty-hint' }, busy ? 'đang lưu…' : 'chạm để gõ'),
    );
    qtyBtn.addEventListener('click', async () => {
      const v = await askNumber(`Số lượng${r.le ? ' lẻ' : ''} date ${formatIsoVn(r.hsd)}`, shown, 0);
      if (v !== null) change(v - shown);
    });

    const menuBtn = el('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Tuỳ chọn' }, '⋮');
    menuBtn.addEventListener('click', () => openLotMenu(r, shown));

    const quickRow = el('div', { class: 'quick-grid' });
    for (const d of [-5, -1, 1, 5]) {
      const b = el(
        'button',
        { class: 'quick-btn', type: 'button', disabled: d < 0 && shown === 0 },
        d > 0 ? `+${d}` : String(d),
      );
      b.addEventListener('click', () => change(d));
      quickRow.appendChild(b);
    }

    return el(
      'div',
      { class: cls ? `card ${cls}` : 'card' },
      el(
        'div',
        { class: 'row-tight' },
        el(
          'div',
          { class: 'flex-1' },
          el('div', { style: 'font-weight: 700; font-size: 16px;' }, `${r.le ? 'Lẻ · ' : ''}Date ${formatIsoVn(r.hsd)}`),
          el('div', { style: 'font-size: 13px;' }, daysLeftText(r.hsd, now)),
        ),
        qtyBtn,
        menuBtn,
      ),
      quickRow,
    );
  };

  const render = () => {
    const s = cache.byKey(key);
    const titleNode = topbar.querySelector('.topbar-title');
    if (titleNode) {
      titleNode.textContent = s ? 'Đọc dữ liệu' : getBarcode() || 'Sản phẩm';
    }
    checkSpinner.style.display = checking ? 'inline-block' : 'none';
    editBtn.style.display = s ? 'inline-flex' : 'none';
    editBtn.onclick = s ? () => openEditProduct(s) : null;

    content.innerHTML = '';
    bottomInner.innerHTML = '';

    if (!s) {
      bottomBar.style.display = 'none';
      if (checking) {
        content.appendChild(el('div', { class: 'empty-state' }, el('span', { class: 'spinner lg' })));
        return;
      }
      if (errorMsg) {
        const retryBtn = el('button', { class: 'btn btn-primary', type: 'button' }, 'Thử lại');
        retryBtn.addEventListener('click', () => void revalidate(false));
        content.appendChild(
          el('div', { class: 'empty-state stack-12' }, el('div', null, errorMsg), retryBtn),
        );
        return;
      }
      const box = el(
        'div',
        { class: 'empty-state stack-12' },
        el('div', { style: 'font-size: 48px;' }, '🔎'),
        el('div', { style: 'font-size: 19px; font-weight: 700; color: var(--ink);' }, 'Chưa có trong kho'),
        getBarcode() ? el('div', null, `Mã ${getBarcode()}`) : null,
      );
      if (getBarcode()) {
        for (const sim of cache.similarBarcodes(getBarcode())) {
          const btn = el(
            'button',
            { class: 'btn btn-outlined btn-full', type: 'button', style: 'white-space: pre-line;' },
            `⇄ Có phải: ${sim.product.name}\n${sim.product.barcode}`,
          );
          btn.addEventListener('click', () => {
            key = sim.key;
            void revalidate(false);
          });
          box.appendChild(btn);
        }
        const addBtn = el('button', { class: 'btn btn-primary btn-full', type: 'button' }, '＋ Ghi sản phẩm này');
        addBtn.addEventListener('click', () => opts.onOpenEntry({ barcode: getBarcode() }));
        box.appendChild(addBtn);
      }
      content.appendChild(box);
      return;
    }

    bottomBar.style.display = 'block';
    const p = s.product;
    const now = new Date();

    const summaryCard = el(
      'div',
      { class: 'card primary stack-8' },
      el('div', { style: 'font-size: 21px; font-weight: 700;' }, p.name),
    );

    if (!s.hasLe) {
      summaryCard.appendChild(
        el(
          'div',
          { class: 'stat-grid' },
          el('div', null, el('div', { class: 'stat-label' }, 'Giá bán'), el('div', { class: 'stat-val' }, formatPrice(p.price))),
          el('div', null, el('div', { class: 'stat-label' }, 'Tổng SL'), el('div', { class: 'stat-val' }, String(s.totalQty))),
          el('div', null, el('div', { class: 'stat-label' }, 'Số date'), el('div', { class: 'stat-val' }, String(s.rows.length))),
        ),
      );
    } else {
      summaryCard.appendChild(
        el(
          'div',
          { class: 'stat-grid' },
          el('div', null, el('div', { class: 'stat-label' }, 'Giá lốc'), el('div', { class: 'stat-val' }, formatPrice(p.price))),
          el('div', null, el('div', { class: 'stat-label' }, 'Tổng lốc'), el('div', { class: 'stat-val' }, String(s.totalQty))),
          el('div', null, el('div', { class: 'stat-label' }, 'Date lốc'), el('div', { class: 'stat-val' }, String(s.lotRows.length))),
        ),
      );
      summaryCard.appendChild(
        el(
          'div',
          { class: 'stat-grid' },
          el('div', null, el('div', { class: 'stat-label' }, 'Giá lẻ'), el('div', { class: 'stat-val' }, formatPrice(s.priceLe))),
          el('div', null, el('div', { class: 'stat-label' }, 'Tổng lẻ'), el('div', { class: 'stat-val' }, String(s.totalLe))),
          el('div', null, el('div', { class: 'stat-label' }, 'Date lẻ'), el('div', { class: 'stat-val' }, String(s.leRows.length))),
        ),
      );
    }
    summaryCard.appendChild(
      el('div', { style: 'font-size: 12px; opacity: 0.85;' }, p.barcode ? `Mã vạch: ${p.barcode}` : 'Không có mã vạch'),
    );
    content.appendChild(summaryCard);

    if (s.lotRows.length > 0) {
      content.appendChild(
        el(
          'div',
          { style: 'font-weight: 700; margin-top: 4px;' },
          s.hasLe ? 'Nguyên lốc (gần hết hạn nhất trước)' : 'Các date (gần hết hạn nhất trước)',
        ),
      );
      for (const r of s.lotRows) content.appendChild(buildLotCard(r, now));
    }
    if (s.hasLe) {
      content.appendChild(el('div', { style: 'font-weight: 700; margin-top: 8px;' }, 'Hàng lẻ (gần hết hạn nhất trước)'));
      for (const r of s.leRows) content.appendChild(buildLotCard(r, now));
    }
    content.appendChild(el('div', { class: 'sync-bar-row' }, syncEl));

    const addLotBtn = el('button', { class: 'btn btn-primary flex-1', type: 'button' }, '＋ Ghi thêm lốc');
    addLotBtn.addEventListener('click', () => opts.onOpenEntry({ preset: p, le: false }));
    const addLeBtn = el('button', { class: 'btn btn-tonal flex-1', type: 'button' }, '＋ Ghi thêm lẻ');
    addLeBtn.addEventListener('click', () => opts.onOpenEntry({ preset: p, le: true }));
    bottomInner.append(addLotBtn, addLeBtn);
  };

  render();
  if (getBarcode()) void revalidate(true);
  else cache.refreshIfStale().catch(() => {});
  const unsub = cache.subscribe(render);

  return {
    el: screen,
    cleanup: () => {
      disposed = true;
      unsub();
      for (const [id, t] of timerMap.entries()) {
        clearTimeout(t);
        const row = cache.rows.find((x) => x.id === id);
        if (row && (pendingMap.get(id) ?? 0) !== 0) {
          flushLot(id, row, true);
        }
      }
      const s = (syncEl as unknown as { _unsub?: () => void })._unsub;
      s?.();
    },
  };
}
