import assert from 'node:assert/strict';
import test from 'node:test';

import { isPlausibleScan, isValidGtin, ScanVoter, upcEToUpcA } from '../src/core/barcode_check.ts';
import {
  daysLeft,
  expiryStatus,
  formatNumber,
  formatPriceInput,
  priceValue,
} from '../src/core/date_parser.ts';
import { InventoryCache, nameMatchScore, type StorageLike } from '../src/core/inventory_cache.ts';
import {
  INVOICE_TTL_MS,
  InvoiceStore,
  invoiceSubtotal,
  invoiceTotal,
} from '../src/core/invoice.ts';
import { normBarcode, productKey, rowFromList } from '../src/core/models.ts';
import { foldText } from '../src/core/text_fold.ts';

function memStorage(): StorageLike {
  const m = new Map<string, string>();
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => {
      m.set(k, v);
    },
  };
}

test('foldText strips Vietnamese accents and normalizes spacing', () => {
  assert.equal(foldText('  Bột ăn dặm  vị Đào '), 'bot an dam vi dao');
  assert.equal(foldText('Đậu Hà Lan'), 'dau ha lan');
});

test('GTIN validation and ScanVoter 3-frame confirmation', () => {
  assert.equal(isValidGtin('5000157065759'), true);
  assert.equal(isValidGtin('9000157065759'), false);
  assert.equal(isPlausibleScan('5000157065759', 'EAN-13'), true);
  assert.equal(isPlausibleScan('9000157065759', 'EAN-13'), false);
  assert.equal(isPlausibleScan('ABC-123', 'Code128'), true);
  assert.equal(upcEToUpcA('04252614'), '042100005264');

  const voter = new ScanVoter(3);
  assert.equal(voter.add(['5000157065759']), null);
  assert.equal(voter.progress, 1);
  assert.equal(voter.add(['5000157065759']), null);
  assert.equal(voter.progress, 2);
  assert.equal(voter.add([]), null); // empty frame does not wipe streak
  assert.equal(voter.add(['5000157065759']), '5000157065759');
});

test('barcode normalization and price formatting', () => {
  assert.equal(normBarcode('012345678905'), '0012345678905');
  assert.equal(productKey('012345678905', 'X'), 'b:0012345678905');
  assert.equal(productKey('', '  Bột  Gạo '), 'n:bột gạo');
  assert.equal(priceValue('140.000 ₫'), 140000);
  assert.equal(priceValue('9a0649ba'), null);
  assert.equal(formatNumber(140000), '140.000');
  assert.equal(formatPriceInput('140000', ''), '140.000');
  assert.equal(formatPriceInput('99999999', '140.000'), '140.000');
});

test('expiry status and fuzzy search / stockList', () => {
  const now = new Date(2026, 11, 29);
  assert.equal(daysLeft('2026-12-28', now), -1);
  assert.equal(expiryStatus('2026-12-28', now), 'expired');
  assert.equal(expiryStatus('2027-02-01', now), 'near');
  assert.equal(expiryStatus('2027-10-01', now), 'ok');

  assert.ok(nameMatchScore('bot dao', 'Bột ăn dặm vị Đào') > 2);
  assert.ok(nameMatchScore('heins', 'Bánh Heinz vị táo') > 0);

  const cache = new InventoryCache({ storage: memStorage() });
  cache.setRows(
    [
      rowFromList(['a1', '5000157065759', 'Bột Heinz Đào', '2027-01-10', 2, 140000, 0]),
      rowFromList(['a2', '5000157065759', 'Bột Heinz Đào', '2027-01-10', 5, 40000, 1]),
      rowFromList(['a3', '5000157065766', 'Bánh Organix', '2026-12-01', 0, 80000, 0]),
    ],
    now,
  );
  assert.equal(cache.nearExpiry(now).length, 1);
  assert.equal(cache.outOfStock().length, 1);
  assert.equal(cache.similarBarcodes('5000157065758').length, 1);
  const stock = cache.stockList();
  assert.equal(stock[0].name, 'Bánh Organix');
  assert.equal(stock[0].qty, 0);
  assert.equal(stock[1].label, 'Bột Heinz Đào');
  assert.equal(stock[2].label, 'Bột Heinz Đào (Lẻ)');
});

test('InvoiceStore auto-aggregation, hold, and 30-min TTL expiry', () => {
  let t = 1_700_000_000_000;
  const store = new InvoiceStore({ storage: memStorage(), clock: () => new Date(t) });
  const row = rowFromList(['r1', '5000157065759', 'Bột Heinz', '2027-06-01', 10, 100000, 0]);

  store.recordAdjust(row, -2);
  store.recordAdjust(row, -1);
  assert.equal(store.invoices.length, 1);
  assert.equal(invoiceSubtotal(store.invoices[0]), 300000);
  store.invoices[0].shipFee = 25000;
  assert.equal(invoiceTotal(store.invoices[0]), 325000);

  // Cộng lại 1 → giảm xuống 2
  store.recordAdjust(row, 1);
  assert.equal(store.invoices[0].items[0].qty, 2);

  // Đang hold thì quá 30 phút vẫn chưa xoá
  const inv = store.invoices[0];
  store.hold(inv);
  t += INVOICE_TTL_MS + 60_000;
  store.purgeExpired();
  assert.equal(store.invoices.length, 1);

  // Release → tính lại 30 phút từ lúc đóng
  store.release(inv);
  store.purgeExpired();
  assert.equal(store.invoices.length, 1);
  t += INVOICE_TTL_MS + 1_000;
  store.purgeExpired();
  assert.equal(store.invoices.length, 0);
});
