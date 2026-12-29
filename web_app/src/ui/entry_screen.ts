import { Api, AuthExpiredException, type NewLot } from '../core/api.ts';
import { formatIsoVn, formatPrice, parsePrice } from '../core/date_parser.ts';
import { InventoryCache } from '../core/inventory_cache.ts';
import { productKey, type InventoryRow, type Product, type ProductSummary } from '../core/models.ts';
import { normKey } from '../core/text_fold.ts';
import {
  attachPriceMask,
  confirmDialog,
  createQtyStepper,
  createTopbar,
  daysLeftText,
  el,
  expiryClass,
  formatMaybePrice,
  pickProductSheet,
  showToast,
} from './helpers.ts';

interface DateDraft {
  hsd: string;
  qty: number;
}

export interface EntryOptions {
  barcode?: string;
  preset?: Product;
  le?: boolean;
  onBack: () => void;
  onSaved: () => void;
  onAuthExpired: () => void;
}

export function renderEntryScreen(opts: EntryOptions): { el: HTMLElement; cleanup: () => void } {
  const cache = InventoryCache.instance;
  let barcode = (opts.barcode ?? opts.preset?.barcode ?? '').trim();
  let le = opts.le ?? false;
  let known: Product | null = null;
  let loading = false;
  let saving = false;
  let tried = false;
  const dates: DateDraft[] = [{ hsd: '', qty: 1 }];

  let nameVal = '';
  let priceVal = '';

  const getSummary = (): ProductSummary | null =>
    known ? cache.byKey(productKey(known.barcode, known.name)) : null;

  const getKnownPrice = (): number => {
    const s = getSummary();
    if (s) return s.priceFor(le);
    return le ? 0 : (known?.price ?? 0);
  };

  const getExisting = (): InventoryRow[] =>
    (getSummary()?.rows ?? []).filter((r) => r.le === le);

  const fillProduct = (p: Product) => {
    known = p;
    nameVal = p.name;
    priceVal = formatMaybePrice(getKnownPrice());
  };

  const initProduct = opts.preset ?? (barcode ? cache.byBarcode(barcode)?.product ?? null : null);
  if (initProduct) fillProduct(initProduct);

  const screen = el('div', { class: 'screen' });
  const topbar = createTopbar({
    title: barcode ? `Ghi · ${barcode}` : 'Ghi hàng không mã vạch',
    onBack: opts.onBack,
  });
  const content = el('main', { class: 'content has-bottom stack-12' });
  const bottomBar = el('div', { class: 'bottom-bar' });
  const bottomInner = el('div', { class: 'bottom-bar-inner' });
  bottomBar.appendChild(bottomInner);
  screen.append(topbar, content, bottomBar);

  let disposed = false;

  const render = () => {
    const titleNode = topbar.querySelector('.topbar-title');
    if (titleNode) {
      titleNode.textContent = barcode ? `Ghi · ${barcode}` : 'Ghi hàng không mã vạch';
    }
    content.innerHTML = '';
    bottomInner.innerHTML = '';

    if (loading) {
      content.appendChild(
        el('div', { class: 'empty-state' }, el('span', { class: 'spinner lg' }), el('div', { style: 'margin-top: 10px;' }, 'Đang kiểm tra kho…')),
      );
      bottomBar.style.display = 'none';
      return;
    }
    bottomBar.style.display = 'block';

    // Banner trạng thái mã vạch / sản phẩm
    const knownPrice = getKnownPrice();
    if (known) {
      const text =
        le && knownPrice === 0
          ? 'Sản phẩm đã có — chưa có giá lẻ, nhập giá 1 hộp một lần'
          : 'Sản phẩm đã có — tên và giá đã điền sẵn';
      content.appendChild(el('div', { class: 'banner green' }, '✅', el('span', null, text)));
    } else if (barcode) {
      const similar = cache.similarBarcodes(barcode);
      if (similar.length === 0) {
        content.appendChild(el('div', { class: 'banner amber' }, '🆕', el('span', null, 'Mã vạch mới — nhập tên và giá một lần')));
      } else {
        content.appendChild(
          el(
            'div',
            { class: 'banner orange' },
            '⚠️',
            el(
              'span',
              null,
              'Mã vạch mới nhưng gần giống sản phẩm đã có (khác 1 số) — có thể camera đọc nhầm. Đối chiếu dãy số trên bao bì:',
            ),
          ),
        );
        for (const p of similar) {
          const btn = el(
            'button',
            { class: 'btn btn-outlined btn-full', type: 'button', style: 'white-space: pre-line;' },
            `⇄ Đúng là: ${p.product.name}\n${p.product.barcode}`,
          );
          btn.addEventListener('click', () => {
            barcode = p.product.barcode;
            fillProduct(p.product);
            render();
            void revalidate();
          });
          content.appendChild(btn);
        }
      }
    } else {
      content.appendChild(
        el('div', { class: 'banner muted' }, '📦', el('span', null, 'Hàng không mã vạch — nhận diện theo tên')),
      );
      if (cache.withoutBarcode.length > 0) {
        const pickBtn = el('button', { class: 'btn btn-outlined btn-full', type: 'button' }, '☰ Chọn sản phẩm không mã đã có');
        pickBtn.addEventListener('click', async () => {
          const p = await pickProductSheet(cache.withoutBarcode, 'Chọn sản phẩm không mã vạch');
          if (p && !disposed) {
            fillProduct(p.product);
            render();
          }
        });
        content.appendChild(pickBtn);
      }
    }

    // Tên sản phẩm
    const nameInput = el('input', {
      class: tried && !nameVal.trim() ? 'input error' : 'input',
      type: 'text',
      value: nameVal,
      placeholder: 'Nhập tên sản phẩm',
    }) as HTMLInputElement;

    const hintWrap = el('div');
    const updateChangeHint = () => {
      const priceNum = parsePrice(priceVal);
      const summary = getSummary();
      const existing = getExisting();
      const changedName =
        known !== null && normKey(nameVal) !== normKey(known.name) && (summary?.rows.length ?? 0) > 0;
      const changedPrice = priceNum > 0 && priceNum !== getKnownPrice() && existing.length > 0;
      const parts: string[] = [];
      if (changedName) parts.push('Tên mới áp dụng cho mọi date (cả lốc và lẻ).');
      if (changedPrice) parts.push(`Giá mới áp dụng cho mọi date ${le ? 'hàng lẻ' : 'hàng lốc'}.`);
      hintWrap.innerHTML = '';
      if (parts.length > 0) {
        hintWrap.appendChild(el('div', { class: 'helper primary' }, parts.join(' ')));
      }
    };

    nameInput.addEventListener('input', () => {
      nameVal = nameInput.value;
      if (tried && nameVal.trim()) nameInput.classList.remove('error');
      if (!barcode) {
        const hit = cache.byKey(productKey('', nameVal));
        const prevKey = known ? productKey(known.barcode, known.name) : null;
        const nextKey = hit ? hit.key : null;
        if (prevKey !== nextKey) {
          known = hit?.product ?? null;
          if (hit && !priceVal.trim()) {
            priceVal = formatMaybePrice(getKnownPrice());
            priceInput.value = priceVal;
          }
        }
      }
      updateChangeHint();
    });

    content.appendChild(
      el(
        'div',
        { class: 'field' },
        el('label', null, 'Tên sản phẩm *'),
        nameInput,
        tried && !nameVal.trim() ? el('div', { class: 'helper error' }, 'Bắt buộc') : null,
      ),
    );

    // Nguyên lốc / Lẻ
    const lotSeg = el('button', { type: 'button', class: !le ? 'active' : '' }, 'Nguyên lốc');
    const leSeg = el('button', { type: 'button', class: le ? 'active' : '' }, 'Lẻ (tách lốc)');
    lotSeg.addEventListener('click', () => {
      if (!le) return;
      le = false;
      priceVal = formatMaybePrice(getKnownPrice());
      render();
    });
    leSeg.addEventListener('click', () => {
      if (le) return;
      le = true;
      priceVal = formatMaybePrice(getKnownPrice());
      render();
    });
    content.appendChild(el('div', { class: 'segmented' }, lotSeg, leSeg));
    if (le) {
      content.appendChild(
        el('div', { class: 'helper' }, 'Hàng lẻ ghi thành dòng riêng: date, số lượng, giá riêng — chung mã và tên với hàng lốc.'),
      );
    }

    // Giá bán
    const priceInput = el('input', {
      class: 'input',
      type: 'text',
      inputmode: 'numeric',
      value: priceVal,
      placeholder: '0',
    }) as HTMLInputElement;
    attachPriceMask(priceInput, (v) => {
      priceVal = v;
      updateChangeHint();
    });

    content.appendChild(
      el(
        'div',
        { class: 'field' },
        el('label', null, le ? 'Giá bán lẻ (1 hộp) · ₫' : 'Giá bán · ₫'),
        priceInput,
        knownPrice > 0 ? el('div', { class: 'helper' }, `Để trống = giữ giá đang lưu ${formatPrice(knownPrice)}`) : null,
      ),
    );
    updateChangeHint();
    content.appendChild(hintWrap);

    // Các date đang có
    const existing = getExisting();
    if (existing.length > 0) {
      const now = new Date();
      const card = el(
        'div',
        { class: 'card' },
        el('div', { style: 'font-weight: 700; font-size: 14px; margin-bottom: 4px;' }, le ? 'Hàng lẻ đang có' : 'Đang có trong kho'),
      );
      for (const r of existing) {
        const cls = expiryClass(r.hsd, now);
        card.appendChild(
          el(
            'div',
            { class: cls ? `existing-row ${cls}` : 'existing-row' },
            `${formatIsoVn(r.hsd)} — ${r.qty} · ${daysLeftText(r.hsd, now)}`,
          ),
        );
      }
      content.appendChild(card);
    }

    // Date nhập lần này
    content.appendChild(el('div', { style: 'font-weight: 700; margin-top: 6px;' }, 'Date nhập lần này'));
    dates.forEach((d, idx) => {
      const dup = Boolean(d.hsd && existing.some((r) => r.hsd === d.hsd));
      const dateInput = el('input', {
        class: tried && !d.hsd ? 'input error' : 'input',
        type: 'date',
        value: d.hsd,
      }) as HTMLInputElement;
      const dupHint = el('div', { class: 'helper' }, dup ? 'Đã có — sẽ hỏi cộng dồn' : '');
      dateInput.addEventListener('change', () => {
        d.hsd = dateInput.value;
        if (tried && d.hsd) dateInput.classList.remove('error');
        dupHint.textContent = d.hsd && existing.some((r) => r.hsd === d.hsd) ? 'Đã có — sẽ hỏi cộng dồn' : '';
      });
      const stepper = createQtyStepper(d.qty, (v) => {
        d.qty = v;
      });
      const removeBtn =
        dates.length > 1
          ? el('button', { class: 'icon-btn', type: 'button', title: 'Bỏ dòng này' }, '✕')
          : null;
      removeBtn?.addEventListener('click', () => {
        dates.splice(idx, 1);
        render();
      });

      content.appendChild(
        el(
          'div',
          { class: 'card' },
          el(
            'div',
            { class: 'row-tight' },
            el('div', { class: 'field flex-1' }, el('label', null, 'Date *'), dateInput, dupHint),
            stepper.root,
            removeBtn,
          ),
          tried && !d.hsd ? el('div', { class: 'helper error', style: 'margin-top: 4px;' }, 'Chọn date') : null,
        ),
      );
    });

    const addDateBtn = el('button', { class: 'btn btn-outlined btn-full', type: 'button' }, '＋ Thêm date khác');
    addDateBtn.addEventListener('click', () => {
      dates.push({ hsd: '', qty: 1 });
      render();
    });
    content.appendChild(addDateBtn);

    // Nút Lưu
    const saveBtn = el(
      'button',
      { class: 'btn btn-primary btn-lg btn-full', type: 'button', disabled: saving },
      saving ? el('span', { class: 'spinner' }) : '💾',
      saving ? 'Đang lưu…' : `Lưu (${dates.length} date${le ? ' lẻ' : ''})`,
    );
    saveBtn.addEventListener('click', () => void doSave());
    bottomInner.appendChild(saveBtn);
  };

  const revalidate = async () => {
    if (!barcode) return;
    loading = known === null;
    render();
    try {
      const res = await Api.lookup(barcode);
      if (disposed) return;
      cache.applyLookup(barcode, res);
      if (res.found && !known) {
        fillProduct(cache.byBarcode(barcode)?.product ?? res.product!);
      }
    } catch (e) {
      if (disposed) return;
      if (e instanceof AuthExpiredException) {
        opts.onAuthExpired();
      } else if (!known) {
        showToast(`Không kiểm tra được với kho: ${e instanceof Error ? e.message : String(e)}`, { error: true });
      }
    } finally {
      if (!disposed) {
        loading = false;
        render();
      }
    }
  };

  const doSave = async () => {
    tried = true;
    const name = nameVal.trim();
    if (!name) {
      render();
      return showToast('Hãy nhập tên sản phẩm', { error: true });
    }
    if (dates.some((d) => !d.hsd)) {
      render();
      return showToast('Còn dòng chưa chọn date', { error: true });
    }

    const byDate = new Map<string, number>();
    for (const d of dates) {
      byDate.set(d.hsd, (byDate.get(d.hsd) ?? 0) + d.qty);
    }
    const lots: NewLot[] = [...byDate.entries()].map(([hsd, qty]) => ({ hsd, qty }));
    const price = parsePrice(priceVal);
    const key = productKey(barcode, name);
    const existing = (cache.byKey(key)?.rows ?? []).filter((r) => r.le === le);
    const kind = le ? ' lẻ' : '';

    const dups = lots.filter((l) => existing.some((r) => r.hsd === l.hsd));
    let merge = false;
    if (dups.length > 0) {
      const msg = dups
        .map((l) => {
          const cur = existing.find((r) => r.hsd === l.hsd)!.qty;
          return `• ${formatIsoVn(l.hsd)}: đang có ${cur} → cộng thêm ${l.qty}`;
        })
        .join('\n');
      merge = await confirmDialog(`Date${kind} đã có trong kho`, msg, { confirm: 'Cộng dồn' });
      if (!merge || disposed) return;
    }

    saving = true;
    render();
    try {
      let results = await Api.add({ barcode, name, price, le, lots, confirmMerge: merge });
      const lateIdx = results
        .map((r, i) => (r.status === 'duplicate' ? i : -1))
        .filter((i) => i >= 0);
      if (lateIdx.length > 0 && !disposed) {
        const msg = lateIdx
          .map((i) => `• ${formatIsoVn(lots[i].hsd)}: đang có ${results[i].currentQty ?? 0} → cộng thêm ${lots[i].qty}`)
          .join('\n');
        const ok = await confirmDialog(`Date${kind} đã có trong kho`, msg, { confirm: 'Cộng dồn' });
        if (ok) {
          const again = await Api.add({
            barcode,
            name,
            price,
            le,
            lots: lateIdx.map((i) => lots[i]),
            confirmMerge: true,
          });
          results = [...results.filter((r) => r.status !== 'duplicate'), ...again];
        }
      }
      const saved = results.filter((r) => r.status === 'created' || r.status === 'merged').length;
      showToast(`Đã lưu ${saved} date${kind} — ${name}`);
      cache.refresh().catch(() => {});
      if (!disposed) opts.onSaved();
    } catch (e) {
      if (disposed) return;
      saving = false;
      render();
      if (e instanceof AuthExpiredException) {
        opts.onAuthExpired();
      } else {
        showToast(e instanceof Error ? e.message : String(e), { error: true });
      }
    }
  };

  render();
  if (barcode) void revalidate();

  return {
    el: screen,
    cleanup: () => {
      disposed = true;
    },
  };
}
