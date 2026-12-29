import { formatNumber, formatPrice, parsePrice } from '../core/date_parser.ts';
import { InventoryCache } from '../core/inventory_cache.ts';
import {
  autoExpiryText,
  InvoiceStore,
  invoiceSubtotal,
  invoiceTitle,
  invoiceTotal,
  invoiceTotalQty,
  type Invoice,
  type InvoiceItem,
} from '../core/invoice.ts';
import { canvasToPngFile, renderInvoiceCanvas, shareOrDownloadInvoice } from '../invoice_canvas.ts';
import {
  attachPriceMask,
  confirmDialog,
  createQtyStepper,
  createTopbar,
  el,
  formatMaybePrice,
  pickProductSheet,
  showModal,
  showToast,
} from './helpers.ts';

// ---------------------------------------------------------------- Danh sách hoá đơn

export function renderInvoiceListScreen(opts: {
  onBack: () => void;
  onEdit: (invoiceId: string) => void;
}): { el: HTMLElement; cleanup: () => void } {
  const store = InvoiceStore.instance;
  store.purgeExpired();

  const screen = el('div', { class: 'screen' });
  screen.appendChild(createTopbar({ title: 'Hoá đơn', onBack: opts.onBack }));
  const content = el('main', { class: 'content has-bottom stack-8' });
  const fab = el('button', { class: 'fab', type: 'button' }, '＋ Tạo hoá đơn');
  fab.addEventListener('click', () => {
    const inv = store.createManual();
    opts.onEdit(inv.id);
  });
  screen.append(content, fab);

  const render = () => {
    content.innerHTML = '';
    const list = store.invoices;
    const now = new Date();
    if (list.length === 0) {
      content.appendChild(
        el(
          'div',
          { class: 'empty-state', style: 'white-space: pre-line;' },
          'Chưa có hoá đơn.\n\nTrừ số lượng ở màn ĐỌC (nút −1, −5…) → tự tạo hoá đơn tạm, 30 phút không trừ thêm thì tự xoá.\nHoặc bấm "Tạo hoá đơn" để tự nhập.',
        ),
      );
      return;
    }
    for (const inv of list) {
      const delBtn = el('button', { class: 'icon-btn', type: 'button', title: 'Xoá hoá đơn' }, '🗑');
      delBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const ok = await confirmDialog(
          'Xoá hoá đơn',
          `Xoá "${invoiceTitle(inv)}" (${invoiceTotalQty(inv)} SP)?`,
          { confirm: 'Xoá', danger: true },
        );
        if (ok) store.remove(inv);
      });
      const card = el(
        'div',
        { class: 'card row-tight', style: 'cursor: pointer;' },
        el('span', { style: 'font-size: 24px;' }, inv.auto ? '⏱' : '🧾'),
        el(
          'div',
          { class: 'flex-1' },
          el('div', { style: 'font-weight: 700;' }, invoiceTitle(inv)),
          el(
            'div',
            { class: 'helper', style: 'white-space: pre-line;' },
            [`${invoiceTotalQty(inv)} SP · ${formatPrice(invoiceTotal(inv))}`, inv.auto ? autoExpiryText(inv, now) : '']
              .filter(Boolean)
              .join('\n'),
          ),
        ),
        delBtn,
      );
      card.addEventListener('click', () => opts.onEdit(inv.id));
      content.appendChild(card);
    }
  };

  render();
  const unsub = store.subscribe(render);
  const tick = setInterval(() => {
    store.purgeExpired();
    render();
  }, 30_000);

  return {
    el: screen,
    cleanup: () => {
      unsub();
      clearInterval(tick);
    },
  };
}

// ---------------------------------------------------------------- Sửa hoá đơn

function openItemDialog(item?: InvoiceItem): Promise<InvoiceItem | null> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (v: InvoiceItem | null, close: () => void) => {
      if (settled) return;
      settled = true;
      close();
      resolve(v);
    };
    showModal(
      (close) => {
        const nameInput = el('input', {
          class: 'input',
          type: 'text',
          value: item?.name ?? '',
          placeholder: 'Tên sản phẩm',
        }) as HTMLInputElement;
        const nameErr = el('div', { class: 'helper error' });
        const priceInput = el('input', {
          class: 'input',
          type: 'text',
          inputmode: 'numeric',
          value: item && item.price > 0 ? formatNumber(item.price) : '',
          placeholder: '0',
        }) as HTMLInputElement;
        attachPriceMask(priceInput);
        let qty = item?.qty ?? 1;
        const stepper = createQtyStepper(qty, (v) => {
          qty = v;
        });

        const cancelBtn = el('button', { class: 'btn btn-text', type: 'button' }, 'Huỷ');
        const saveBtn = el('button', { class: 'btn btn-primary', type: 'button' }, 'Lưu');
        cancelBtn.addEventListener('click', () => finish(null, close));
        saveBtn.addEventListener('click', () => {
          const n = nameInput.value.trim();
          if (!n) {
            nameErr.textContent = 'Bắt buộc';
            return;
          }
          finish({ name: n, price: parsePrice(priceInput.value), qty, key: item?.key ?? null }, close);
        });
        if (!item) setTimeout(() => nameInput.focus(), 40);
        return el(
          'div',
          { class: 'modal-box stack-12', role: 'dialog', 'aria-modal': 'true' },
          el('h2', { class: 'modal-title', style: 'margin: 0;' }, item ? 'Sửa dòng' : 'Thêm sản phẩm'),
          el('div', { class: 'field' }, el('label', null, 'Tên sản phẩm'), nameInput, nameErr),
          el('div', { class: 'field' }, el('label', null, 'Đơn giá · ₫'), priceInput),
          el('div', { class: 'row' }, el('span', { class: 'flex-1' }, 'Số lượng'), stepper.root),
          el('div', { class: 'modal-actions' }, cancelBtn, saveBtn),
        );
      },
      { onDismiss: () => !settled && ((settled = true), resolve(null)) },
    );
  });
}

export function renderInvoiceEditScreen(opts: {
  invoiceId: string;
  onBack: () => void;
  onPreview: (invoiceId: string) => void;
}): { el: HTMLElement; cleanup: () => void } {
  const store = InvoiceStore.instance;
  const inv = store.byId(opts.invoiceId);
  const screen = el('div', { class: 'screen' });
  if (!inv) {
    screen.append(
      createTopbar({ title: 'Hoá đơn', onBack: opts.onBack }),
      el('div', { class: 'empty-state' }, 'Hoá đơn không còn tồn tại.'),
    );
    return { el: screen, cleanup: () => {} };
  }

  store.hold(inv);

  const delInvBtn = el('button', { class: 'icon-btn', type: 'button', title: 'Xoá hoá đơn' }, '🗑');
  delInvBtn.addEventListener('click', async () => {
    const ok = await confirmDialog('Xoá hoá đơn', 'Xoá cả hoá đơn này?', { confirm: 'Xoá', danger: true });
    if (ok) {
      store.remove(inv);
      opts.onBack();
    }
  });

  screen.appendChild(
    createTopbar({
      title: inv.auto ? 'Hoá đơn tự tạo' : 'Hoá đơn',
      onBack: opts.onBack,
      actions: [delInvBtn],
    }),
  );

  const content = el('main', { class: 'content has-bottom stack-12' });
  const customerInput = el('input', {
    class: 'input',
    type: 'text',
    value: inv.customer,
    placeholder: 'Tên khách hàng',
  }) as HTMLInputElement;
  customerInput.addEventListener('input', () => {
    inv.customer = customerInput.value;
    store.changed(inv);
  });

  const shipInput = el('input', {
    class: 'input',
    type: 'text',
    inputmode: 'numeric',
    value: formatMaybePrice(inv.shipFee),
    placeholder: '0',
  }) as HTMLInputElement;
  attachPriceMask(shipInput, (v) => {
    inv.shipFee = parsePrice(v);
    store.changed(inv);
    renderTotals();
  });

  const itemsTitle = el('div', { style: 'font-weight: 700;' });
  const itemsWrap = el('div', { class: 'stack-8' });
  const totalsWrap = el('div', { class: 'stack-8' });

  const renderTotals = () => {
    itemsTitle.textContent = `Sản phẩm (${invoiceTotalQty(inv)})`;
    totalsWrap.innerHTML = '';
    totalsWrap.append(
      el(
        'div',
        { class: 'sum-row' },
        el('span', null, `Tổng sản phẩm (${invoiceTotalQty(inv)} SP)`),
        el('span', null, formatPrice(invoiceSubtotal(inv))),
      ),
      el(
        'div',
        { class: 'sum-row' },
        el('span', null, 'Phí ship'),
        el('span', null, formatPrice(inv.shipFee)),
      ),
      el('div', { class: 'list-divider' }),
      el(
        'div',
        { class: 'sum-row bold' },
        el('span', null, 'Tổng hoá đơn'),
        el('span', null, formatPrice(invoiceTotal(inv))),
      ),
    );
  };

  const renderItems = () => {
    itemsWrap.innerHTML = '';
    if (inv.items.length === 0) {
      itemsWrap.appendChild(
        el('div', { class: 'helper', style: 'padding: 8px 0;' }, 'Chưa có sản phẩm — thêm từ kho hoặc nhập tay.'),
      );
    } else {
      for (const item of inv.items) {
        const stepper = createQtyStepper(item.qty, (v) => {
          item.qty = v;
          store.changed(inv);
          renderItems();
        });
        const removeBtn = el('button', { class: 'icon-btn', type: 'button', title: 'Bỏ dòng này' }, '✕');
        removeBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          inv.items = inv.items.filter((x) => x !== item);
          store.changed(inv);
          renderItems();
        });
        const card = el(
          'div',
          { class: 'card row-tight', style: 'cursor: pointer;' },
          el(
            'div',
            { class: 'flex-1' },
            el('div', { style: 'font-weight: 600;' }, item.name),
            el('div', { class: 'helper' }, `${formatPrice(item.price)} × ${item.qty} = ${formatPrice(item.price * item.qty)}`),
          ),
          stepper.root,
          removeBtn,
        );
        card.addEventListener('click', async () => {
          const out = await openItemDialog(item);
          if (!out) return;
          item.name = out.name;
          item.price = out.price;
          item.qty = out.qty;
          store.changed(inv);
          renderItems();
        });
        itemsWrap.appendChild(card);
      }
    }
    renderTotals();
  };

  const addFromStockBtn = el('button', { class: 'btn btn-outlined flex-1', type: 'button' }, '📦 Thêm từ kho');
  addFromStockBtn.addEventListener('click', async () => {
    const s = await pickProductSheet(InventoryCache.instance.products, 'Chọn sản phẩm trong kho');
    if (!s) return;
    let le = false;
    if (s.hasLe && s.lotRows.length > 0) {
      const choice = await new Promise<boolean | null>((resolve) => {
        showModal(
          (close) => {
            const b1 = el('button', { class: 'menu-item', type: 'button' }, `Nguyên lốc · ${formatPrice(s.product.price)}`);
            const b2 = el('button', { class: 'menu-item', type: 'button' }, `Lẻ · ${formatPrice(s.priceLe)}`);
            b1.addEventListener('click', () => {
              close();
              resolve(false);
            });
            b2.addEventListener('click', () => {
              close();
              resolve(true);
            });
            return el(
              'div',
              { class: 'modal-box', role: 'dialog', 'aria-modal': 'true' },
              el('h2', { class: 'modal-title' }, s.product.name),
              el('div', { class: 'menu-list' }, b1, b2),
            );
          },
          { onDismiss: () => resolve(null) },
        );
      });
      if (choice === null) return;
      le = choice;
    } else if (s.hasLe) {
      le = true;
    }
    const key = `${s.key}${le ? '|le' : ''}`;
    const have = inv.items.find((i) => i.key === key);
    if (have) have.qty += 1;
    else inv.items.push({ name: le ? `${s.product.name} (lẻ)` : s.product.name, price: s.priceFor(le), qty: 1, key });
    store.changed(inv);
    renderItems();
  });

  const addManualBtn = el('button', { class: 'btn btn-outlined flex-1', type: 'button' }, '✎ Nhập tay');
  addManualBtn.addEventListener('click', async () => {
    const out = await openItemDialog();
    if (!out) return;
    inv.items.push(out);
    store.changed(inv);
    renderItems();
  });

  content.append(
    el('div', { class: 'field' }, el('label', null, 'Khách hàng'), customerInput),
    itemsTitle,
    itemsWrap,
    el('div', { class: 'row-tight' }, addFromStockBtn, addManualBtn),
    el('div', { class: 'field' }, el('label', null, 'Phí ship · ₫'), shipInput),
    totalsWrap,
  );
  if (inv.auto) {
    content.append(
      el(
        'div',
        { class: 'helper' },
        'Hoá đơn tự tạo: gom các lần trừ số lượng; 30 phút không trừ / sửa thêm thì tự xoá. Sửa ở đây không đổi số lượng trong kho.',
      ),
    );
  }

  const exportBtn = el('button', { class: 'btn btn-primary btn-lg btn-full', type: 'button' }, '🧾 Xuất hoá đơn');
  exportBtn.addEventListener('click', () => {
    if (inv.items.length === 0) return showToast('Hoá đơn chưa có sản phẩm', { error: true });
    opts.onPreview(inv.id);
  });

  screen.append(content, el('div', { class: 'bottom-bar' }, el('div', { class: 'bottom-bar-inner' }, exportBtn)));
  renderItems();

  return {
    el: screen,
    cleanup: () => {
      store.release(inv);
    },
  };
}

// ---------------------------------------------------------------- Xem trước & xuất PNG

export function renderInvoicePreviewScreen(opts: {
  invoiceId: string;
  onBack: () => void;
  onExported: () => void;
}): { el: HTMLElement; cleanup: () => void } {
  const store = InvoiceStore.instance;
  const inv: Invoice | null = store.byId(opts.invoiceId);
  const screen = el('div', { class: 'screen' });
  if (!inv) {
    screen.append(
      createTopbar({ title: 'Xem trước hoá đơn', onBack: opts.onBack }),
      el('div', { class: 'empty-state' }, 'Hoá đơn không còn tồn tại.'),
    );
    return { el: screen, cleanup: () => {} };
  }

  store.hold(inv);
  const at = new Date();
  const canvas = renderInvoiceCanvas(inv);
  let pngFile: File | null = null;
  let previewUrl = '';

  const imgEl = el('img', { class: 'preview-img', alt: 'Hoá đơn tạm tính' }) as HTMLImageElement;
  canvasToPngFile(canvas, at)
    .then((file) => {
      pngFile = file;
      previewUrl = URL.createObjectURL(file);
      imgEl.src = previewUrl;
    })
    .catch(() => {
      showToast('Không tạo được ảnh hoá đơn', { error: true });
    });

  screen.appendChild(createTopbar({ title: 'Xem trước hoá đơn', onBack: opts.onBack }));
  const wrap = el(
    'div',
    { class: 'preview-wrap', style: 'padding-bottom: calc(104px + var(--safe-bottom));' },
    el('div', { class: 'stack-8', style: 'align-items: center; display: flex; flex-direction: column;' },
      imgEl,
      el('div', { class: 'helper', style: 'color: #222; text-align: center;' }, 'Mẹo iPhone: có thể nhấn giữ ảnh → "Lưu vào Ảnh"'),
    ),
  );

  const editBtn = el('button', { class: 'btn btn-outlined flex-1 btn-lg', type: 'button' }, '✎ Chỉnh sửa');
  editBtn.addEventListener('click', opts.onBack);

  let saving = false;
  const saveBtn = el('button', { class: 'btn btn-primary flex-1 btn-lg', type: 'button' }, '⤓ Lưu / Chia sẻ ảnh');
  saveBtn.addEventListener('click', async () => {
    if (saving) return;
    saving = true;
    saveBtn.disabled = true;
    try {
      const file = pngFile ?? (await canvasToPngFile(canvas, at));
      const outcome = await shareOrDownloadInvoice(file);
      if (outcome === 'cancelled') {
        saving = false;
        saveBtn.disabled = false;
        return;
      }
      store.remove(inv);
      showToast(outcome === 'shared' ? 'Đã mở bảng Lưu / Chia sẻ ảnh hoá đơn' : 'Đã tải ảnh hoá đơn PNG');
      opts.onExported();
    } catch (e) {
      saving = false;
      saveBtn.disabled = false;
      showToast(`Không lưu được ảnh: ${e instanceof Error ? e.message : String(e)}`, { error: true });
    }
  });

  screen.append(
    wrap,
    el('div', { class: 'bottom-bar' }, el('div', { class: 'bottom-bar-inner' }, editBtn, saveBtn)),
  );

  return {
    el: screen,
    cleanup: () => {
      store.release(inv);
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    },
  };
}
