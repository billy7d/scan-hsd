import './styles.css';

import { Api } from './core/api.ts';
import { InventoryCache } from './core/inventory_cache.ts';
import { InvoiceStore } from './core/invoice.ts';
import type { ExpiryFilter, Product } from './core/models.ts';
import { openScanner, type ScanMode } from './scanner.ts';
import { renderEntryScreen } from './ui/entry_screen.ts';
import { confirmDialog, showToast } from './ui/helpers.ts';
import { renderHomeScreen } from './ui/home_screen.ts';
import {
  renderInvoiceEditScreen,
  renderInvoiceListScreen,
  renderInvoicePreviewScreen,
} from './ui/invoice_screens.ts';
import { renderProductScreen } from './ui/product_screen.ts';
import { renderSearchScreen } from './ui/search_screen.ts';
import { renderStockListScreen } from './ui/stock_list_screen.ts';

type Route =
  | { name: 'home' }
  | { name: 'search'; filter?: ExpiryFilter; autofocus?: boolean }
  | { name: 'entry'; barcode?: string; preset?: Product; le?: boolean; fromScan?: ScanMode }
  | { name: 'product'; barcode?: string; productKey?: string; fromScan?: ScanMode }
  | { name: 'stockList' }
  | { name: 'invoices' }
  | { name: 'invoiceEdit'; invoiceId: string }
  | { name: 'invoicePreview'; invoiceId: string };

const root = document.getElementById('app')!;
const stack: Route[] = [{ name: 'home' }];
let currentCleanup: (() => void) | null = null;
let signedInEmail = '';
let authPrompted = false;

function handleAuthExpired(): void {
  if (authPrompted) return;
  authPrompted = true;
  void confirmDialog(
    'Phiên đăng nhập đã hết hạn',
    'Cloudflare Access cần xác thực lại email (OTP). Bấm "Tải lại" để đăng nhập lại.',
    { confirm: 'Tải lại', cancel: 'Để sau' },
  ).then((ok) => {
    authPrompted = false;
    if (ok) window.location.reload();
  });
}

function push(route: Route): void {
  stack.push(route);
  renderTop();
  window.scrollTo(0, 0);
}

function replaceTop(route: Route): void {
  stack[stack.length - 1] = route;
  renderTop();
  window.scrollTo(0, 0);
}

function pop(resumeScanMode?: ScanMode): void {
  if (stack.length > 1) stack.pop();
  renderTop();
  window.scrollTo(0, 0);
  if (resumeScanMode) {
    void startScanLoop(resumeScanMode);
  }
}

function popToInvoices(): void {
  while (stack.length > 1 && stack[stack.length - 1].name !== 'invoices') {
    stack.pop();
  }
  renderTop();
  window.scrollTo(0, 0);
}

async function startScanLoop(initialMode: ScanMode): Promise<void> {
  const result = await openScanner(initialMode);
  if (!result) return;
  if (result.mode === 'write') {
    push({ name: 'entry', barcode: result.code, fromScan: 'write' });
  } else {
    push({ name: 'product', barcode: result.code, fromScan: 'read' });
  }
}

function renderTop(): void {
  currentCleanup?.();
  currentCleanup = null;
  const route = stack[stack.length - 1];
  let view: { el: HTMLElement; cleanup: () => void };

  switch (route.name) {
    case 'home':
      view = renderHomeScreen({
        onScan: (mode) => void startScanLoop(mode),
        onInvoices: () => push({ name: 'invoices' }),
        onSearch: (opts) => push({ name: 'search', filter: opts?.filter, autofocus: opts?.autofocus }),
        onEntryNoBarcode: () => push({ name: 'entry' }),
        onStockList: () => push({ name: 'stockList' }),
        onAuthExpired: handleAuthExpired,
        getEmail: () => signedInEmail,
      });
      break;
    case 'search':
      view = renderSearchScreen({
        initialFilter: route.filter,
        autofocus: route.autofocus,
        onBack: () => pop(),
        onScanRead: () => void startScanLoop('read'),
        onOpenProduct: (productKey) => push({ name: 'product', productKey }),
        onAuthExpired: handleAuthExpired,
      });
      break;
    case 'entry':
      view = renderEntryScreen({
        barcode: route.barcode,
        preset: route.preset,
        le: route.le,
        onBack: () => pop(route.fromScan),
        onSaved: () => pop(route.fromScan),
        onAuthExpired: handleAuthExpired,
      });
      break;
    case 'product':
      view = renderProductScreen({
        barcode: route.barcode,
        productKey: route.productKey,
        onBack: () => pop(route.fromScan),
        onOpenEntry: (opts) => push({ name: 'entry', barcode: opts.barcode, preset: opts.preset, le: opts.le }),
        onAuthExpired: handleAuthExpired,
      });
      break;
    case 'stockList':
      view = renderStockListScreen({
        onBack: () => pop(),
        onOpenProduct: (productKey) => push({ name: 'product', productKey }),
        onAuthExpired: handleAuthExpired,
      });
      break;
    case 'invoices':
      view = renderInvoiceListScreen({
        onBack: () => pop(),
        onEdit: (invoiceId) => push({ name: 'invoiceEdit', invoiceId }),
      });
      break;
    case 'invoiceEdit':
      view = renderInvoiceEditScreen({
        invoiceId: route.invoiceId,
        onBack: () => pop(),
        onPreview: (invoiceId) => push({ name: 'invoicePreview', invoiceId }),
      });
      break;
    case 'invoicePreview':
      view = renderInvoicePreviewScreen({
        invoiceId: route.invoiceId,
        onBack: () => pop(),
        onExported: () => popToInvoices(),
      });
      break;
  }

  root.innerHTML = '';
  root.appendChild(view.el);
  currentCleanup = view.cleanup;
}

// Khởi động ứng dụng
const cache = InventoryCache.instance;
cache.load();
InvoiceStore.instance.load();
InvoiceStore.instance.startAutoPurge();
renderTop();

// Tải lại kho và kiểm tra phiên đăng nhập ở nền.
void Api.me()
  .then((res) => {
    signedInEmail = res.email;
    if (stack[stack.length - 1].name === 'home') renderTop();
  })
  .catch((e) => {
    if (e instanceof Error && e.name === 'AuthExpiredException') handleAuthExpired();
  });

void cache.refresh().catch((e) => {
  if (e instanceof Error && e.name === 'AuthExpiredException') {
    handleAuthExpired();
  } else if (cache.rows.length === 0) {
    showToast(e instanceof Error ? e.message : String(e), { error: true });
  }
});

// Làm mới kho & dọn hoá đơn tự tạo khi quay lại app.
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) {
    cache.refreshIfStale().catch((e) => {
      if (e instanceof Error && e.name === 'AuthExpiredException') handleAuthExpired();
    });
    InvoiceStore.instance.purgeExpired();
  }
});

// Đăng ký Service Worker chỉ trên production HTTPS.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}

// Tránh cảnh báo TS unused cho replaceTop (sẵn sàng khi cần chuyển route).
void replaceTop;
