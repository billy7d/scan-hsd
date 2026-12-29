// Tiện ích giao diện dùng chung: DOM helper, toast, modal xác nhận, nhập số, chọn sản phẩm, SyncStatus.

import { daysLeftText, expiryStatus, formatPrice, formatPriceInput, hhmm } from '../core/date_parser.ts';
import { InventoryCache, nameMatchScore } from '../core/inventory_cache.ts';
import type { ProductSummary } from '../core/models.ts';

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs?: Record<string, string | number | boolean | null | undefined> | null,
  ...children: (Node | string | null | undefined | false)[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === null || v === undefined || v === false) continue;
      if (v === true) {
        node.setAttribute(k, '');
      } else {
        node.setAttribute(k, String(v));
      }
    }
  }
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
  }
  return node;
}

export function expiryClass(hsd: string, now: Date = new Date()): '' | 'near' | 'expired' {
  const s = expiryStatus(hsd, now);
  if (s === 'expired') return 'expired';
  if (s === 'near') return 'near';
  return '';
}

export { daysLeftText };

let toastTimer: ReturnType<typeof setTimeout> | null = null;
export function showToast(msg: string, opts?: { error?: boolean; duration?: number }): void {
  const root = document.getElementById('toast-root');
  if (!root) return;
  root.innerHTML = '';
  const div = el('div', { class: opts?.error ? 'toast error' : 'toast', role: 'status' }, msg);
  div.addEventListener('click', () => {
    root.innerHTML = '';
    if (toastTimer) clearTimeout(toastTimer);
  });
  root.appendChild(div);
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    if (root.contains(div)) root.innerHTML = '';
  }, opts?.duration ?? (opts?.error ? 4500 : 2600));
}

function modalRoot(): HTMLElement {
  return document.getElementById('modal-root') ?? document.body;
}

export function showModal(
  build: (close: () => void) => HTMLElement,
  opts?: { sheet?: boolean; dismissible?: boolean; onDismiss?: () => void },
): () => void {
  const dismissible = opts?.dismissible ?? true;
  const backdrop = el('div', {
    class: opts?.sheet ? 'modal-backdrop sheet' : 'modal-backdrop',
  });
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    backdrop.remove();
  };
  if (dismissible) {
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) {
        close();
        opts?.onDismiss?.();
      }
    });
  }
  backdrop.appendChild(build(close));
  modalRoot().appendChild(backdrop);
  return close;
}

export function confirmDialog(
  title: string,
  message: string,
  opts?: { confirm?: string; cancel?: string; danger?: boolean },
): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    const done = (val: boolean, close: () => void) => {
      if (settled) return;
      settled = true;
      close();
      resolve(val);
    };
    showModal(
      (close) => {
        const cancelBtn = el('button', { class: 'btn btn-text', type: 'button' }, opts?.cancel ?? 'Huỷ');
        const okBtn = el(
          'button',
          { class: opts?.danger ? 'btn btn-danger' : 'btn btn-primary', type: 'button' },
          opts?.confirm ?? 'Đồng ý',
        );
        cancelBtn.addEventListener('click', () => done(false, close));
        okBtn.addEventListener('click', () => done(true, close));
        return el(
          'div',
          { class: 'modal-box', role: 'dialog', 'aria-modal': 'true' },
          el('h2', { class: 'modal-title' }, title),
          el('div', { class: 'modal-body' }, message),
          el('div', { class: 'modal-actions' }, cancelBtn, okBtn),
        );
      },
      { onDismiss: () => !settled && ((settled = true), resolve(false)) },
    );
  });
}

export async function runWithProgress<T>(label: string, fn: () => Promise<T>): Promise<T> {
  const close = showModal(
    () =>
      el(
        'div',
        { class: 'modal-box', role: 'alertdialog' },
        el(
          'div',
          { class: 'row' },
          el('span', { class: 'spinner lg' }),
          el('div', { class: 'flex-1' }, label),
        ),
      ),
    { dismissible: false },
  );
  try {
    return await fn();
  } finally {
    close();
  }
}

export function askNumber(title: string, initial: number, min = 0): Promise<number | null> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (val: number | null, close: () => void) => {
      if (settled) return;
      settled = true;
      close();
      resolve(val);
    };
    showModal(
      (close) => {
        const input = el('input', {
          class: 'input',
          type: 'text',
          inputmode: 'numeric',
          pattern: '[0-9]*',
          value: String(initial),
          style: 'font-size: 28px; text-align: center; font-weight: 700;',
        }) as HTMLInputElement;
        const submit = () => {
          const digits = input.value.replace(/[^\d]/g, '');
          const n = digits ? Number.parseInt(digits, 10) : NaN;
          if (!Number.isFinite(n) || n < min) return finish(null, close);
          finish(n, close);
        };
        input.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            submit();
          }
        });
        const cancelBtn = el('button', { class: 'btn btn-text', type: 'button' }, 'Huỷ');
        const okBtn = el('button', { class: 'btn btn-primary', type: 'button' }, 'OK');
        cancelBtn.addEventListener('click', () => finish(null, close));
        okBtn.addEventListener('click', submit);
        setTimeout(() => {
          input.focus();
          input.select();
        }, 40);
        return el(
          'div',
          { class: 'modal-box', role: 'dialog', 'aria-modal': 'true' },
          el('h2', { class: 'modal-title' }, title),
          input,
          el('div', { class: 'modal-actions' }, cancelBtn, okBtn),
        );
      },
      { onDismiss: () => !settled && ((settled = true), resolve(null)) },
    );
  });
}

export function attachPriceMask(input: HTMLInputElement, onChange?: (raw: string) => void): void {
  let prev = input.value;
  input.addEventListener('input', () => {
    const next = formatPriceInput(input.value, prev);
    if (next !== input.value) input.value = next;
    prev = next;
    onChange?.(next);
  });
}

export function createQtyStepper(
  initial: number,
  onChange: (val: number) => void,
  opts?: { min?: number; max?: number },
): { root: HTMLElement; setValue: (v: number) => void } {
  const min = opts?.min ?? 1;
  const max = opts?.max ?? 999_999;
  let value = Math.max(min, Math.min(max, initial));
  const minus = el('button', { class: 'stepper-btn', type: 'button', 'aria-label': 'Giảm' }, '−') as HTMLButtonElement;
  const valBtn = el('button', { class: 'stepper-val', type: 'button', title: 'Chạm để nhập số' }, String(value));
  const plus = el('button', { class: 'stepper-btn', type: 'button', 'aria-label': 'Tăng' }, '+') as HTMLButtonElement;

  const sync = () => {
    valBtn.textContent = String(value);
    minus.disabled = value <= min;
    plus.disabled = value >= max;
  };
  const set = (next: number, notify: boolean) => {
    value = Math.max(min, Math.min(max, next));
    sync();
    if (notify) onChange(value);
  };
  minus.addEventListener('click', (e) => {
    e.stopPropagation();
    if (value > min) set(value - 1, true);
  });
  plus.addEventListener('click', (e) => {
    e.stopPropagation();
    if (value < max) set(value + 1, true);
  });
  valBtn.addEventListener('click', async (e) => {
    e.stopPropagation();
    const n = await askNumber('Số lượng', value, min);
    if (n !== null) set(n, true);
  });
  sync();
  return { root: el('div', { class: 'stepper' }, minus, valBtn, plus), setValue: (v) => set(v, false) };
}

export function createSyncStatus(onAuthExpired?: () => void): HTMLElement {
  const cache = InventoryCache.instance;
  const wrap = el('div', { class: 'sync-bar' });
  const render = () => {
    wrap.innerHTML = '';
    if (cache.lastError && !cache.refreshing) {
      wrap.appendChild(el('span', { title: cache.lastError }, '⚠️'));
    }
    const label = cache.fetchedAt ? `Dữ liệu lúc ${hhmm(cache.fetchedAt)}` : 'Chưa có dữ liệu';
    wrap.appendChild(el('span', null, label));
    if (cache.refreshing) {
      wrap.appendChild(el('span', { class: 'spinner', style: 'margin-left: 4px;' }));
    } else {
      const btn = el('button', { class: 'icon-btn', type: 'button', title: 'Tải lại từ kho', 'aria-label': 'Tải lại từ kho' }, '↻');
      btn.addEventListener('click', () => {
        cache.refresh().catch((e: unknown) => {
          if (e instanceof Error && e.name === 'AuthExpiredException' && onAuthExpired) {
            onAuthExpired();
          } else {
            showToast(e instanceof Error ? e.message : String(e), { error: true });
          }
        });
      });
      wrap.appendChild(btn);
    }
  };
  render();
  const unsub = cache.subscribe(render);
  (wrap as unknown as { _unsub?: () => void })._unsub = unsub;
  return wrap;
}

export function pickProductSheet(items: ProductSummary[], title = 'Chọn sản phẩm'): Promise<ProductSummary | null> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (p: ProductSummary | null, close: () => void) => {
      if (settled) return;
      settled = true;
      close();
      resolve(p);
    };
    showModal(
      (close) => {
        const search = el('input', {
          class: 'input',
          type: 'search',
          placeholder: 'Gõ tên (không cần dấu)',
          style: 'margin-bottom: 10px;',
        }) as HTMLInputElement;
        const listEl = el('div', { style: 'flex: 1; overflow-y: auto;' });
        const renderList = () => {
          listEl.innerHTML = '';
          const q = search.value.trim();
          const filtered = q ? items.filter((p) => nameMatchScore(q, p.product.name) > 0) : items;
          if (filtered.length === 0) {
            listEl.appendChild(el('div', { class: 'empty-state' }, 'Không có sản phẩm phù hợp'));
            return;
          }
          for (const p of filtered) {
            const tile = el(
              'button',
              { class: 'summary-tile', type: 'button' },
              el(
                'div',
                { class: 'flex-1' },
                el('div', { class: 'summary-tile-title' }, p.product.name),
                el('div', { class: 'summary-tile-sub' }, p.summaryText),
              ),
              el('span', null, '›'),
            );
            tile.addEventListener('click', () => finish(p, close));
            listEl.appendChild(tile);
          }
        };
        search.addEventListener('input', renderList);
        renderList();
        const closeBtn = el('button', { class: 'btn btn-text', type: 'button' }, 'Đóng');
        closeBtn.addEventListener('click', () => finish(null, close));
        return el(
          'div',
          { class: 'modal-box', role: 'dialog', 'aria-modal': 'true' },
          el('div', { class: 'row' }, el('h2', { class: 'modal-title flex-1', style: 'margin: 0;' }, title), closeBtn),
          el('div', { style: 'height: 10px;' }),
          search,
          listEl,
        );
      },
      { sheet: true, onDismiss: () => !settled && ((settled = true), resolve(null)) },
    );
  });
}

export function createTopbar(opts: {
  title?: string;
  onBack?: () => void;
  actions?: HTMLElement[];
  searchEl?: HTMLElement;
}): HTMLElement {
  const bar = el('header', { class: 'topbar' });
  if (opts.onBack) {
    const back = el('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Quay lại' }, '←');
    back.addEventListener('click', opts.onBack);
    bar.appendChild(back);
  }
  if (opts.searchEl) {
    bar.appendChild(opts.searchEl);
  } else {
    bar.appendChild(el('h1', { class: 'topbar-title' }, opts.title ?? 'Kho ăn dặm'));
  }
  for (const act of opts.actions ?? []) bar.appendChild(act);
  return bar;
}

export function formatMaybePrice(v: number): string {
  return v > 0 ? formatPrice(v).replace(' ₫', '') : '';
}
