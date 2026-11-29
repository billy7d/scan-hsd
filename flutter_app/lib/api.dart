// Gọi API kho trên babyJoy (`/api/stock`, workers/stock.ts) — cùng cách gọi với Apps Script cũ (apps_script/Code.gs).

import 'dart:convert';

import 'package:http/http.dart' as http;

import 'config.dart';
import 'date_parser.dart';
import 'models.dart';

class ApiException implements Exception {
  final String message;
  ApiException(this.message);
  @override
  String toString() => message;
}

/// Date đã bị người khác sửa (`conflict`) hoặc không còn (`notFound`) — app cần tải lại.
class ConflictException extends ApiException {
  final String status;
  ConflictException(this.status) : super('Dữ liệu vừa thay đổi, hãy kiểm tra lại');
}

/// Kết quả lệnh ghi: created | updated | duplicate | merged | deleted | notFound …
class WriteResult {
  final String status;
  final String? id;
  final String? hsd;
  final int? currentQty;
  final int? newQty;
  final int? rowsChanged;

  /// Mở lốc: dòng lẻ nhận hàng và số lượng mới của nó.
  final String? leId;
  final int? leQty;

  WriteResult.fromJson(Map<String, dynamic> j)
      : status = j['status']?.toString() ?? '',
        id = j['id']?.toString(),
        hsd = j['hsd']?.toString(),
        currentQty = (j['currentQty'] as num?)?.toInt(),
        newQty = (j['newQty'] as num?)?.toInt(),
        rowsChanged = (j['rowsChanged'] as num?)?.toInt(),
        leId = j['leId']?.toString(),
        leQty = (j['leQty'] as num?)?.toInt();
}

/// Một date cần ghi.
class NewLot {
  final String hsd; // yyyy-MM-dd
  final int qty;
  const NewLot(this.hsd, this.qty);
  Map<String, dynamic> toJson() => {'hsd': hsd, 'qty': qty};
}

class Api {
  static http.Client client = http.Client();
  static const _timeout = Duration(seconds: 30);

  static Uri get _base => Uri.parse(Config.stockUrl);

  /// Chưa điền key thật vào lib/config.dart.
  static bool get notConfigured => Config.stockKey.isEmpty || Config.stockKey == 'DOI_KEY_NAY';

  static Map<String, String> get _headers => {'x-stock-key': Config.stockKey};

  static Future<Map<String, dynamic>> _get(Map<String, String> params) async {
    final uri = _base.replace(queryParameters: params);
    return _decode(await _send(() => client.get(uri, headers: _headers)));
  }

  static Future<Map<String, dynamic>> _post(Map<String, dynamic> body) async {
    final res = await _send(() => client.post(
          _base,
          headers: {..._headers, 'Content-Type': 'application/json; charset=utf-8'},
          body: jsonEncode(body),
        ));
    return _decode(res);
  }

  static Future<http.Response> _send(Future<http.Response> Function() fn) async {
    if (notConfigured) throw ApiException('Chưa cấu hình key kho trong lib/config.dart');
    try {
      return await fn().timeout(_timeout);
    } catch (_) {
      throw ApiException('Không kết nối được máy chủ kho — kiểm tra mạng rồi thử lại');
    }
  }

  static Map<String, dynamic> _decode(http.Response res) {
    Map<String, dynamic>? j;
    try {
      j = Map<String, dynamic>.from(jsonDecode(utf8.decode(res.bodyBytes)) as Map);
    } catch (_) {
      j = null;
    }
    // Máy chủ kho trả {ok:false, error} kèm cả lỗi key (401) và lỗi máy chủ (5xx): hiện đúng câu báo lỗi.
    if (j == null) {
      throw ApiException(res.statusCode == 200 ? 'Phản hồi không hợp lệ từ máy chủ kho' : 'Lỗi máy chủ (${res.statusCode})');
    }
    if (j['ok'] != true) throw ApiException(j['error']?.toString() ?? 'Lỗi máy chủ (${res.statusCode})');
    return j;
  }

  static Map<String, dynamic> _checked(Map<String, dynamic> j) {
    final s = j['status'];
    if (s == 'conflict' || s == 'notFound') throw ConflictException(s as String);
    return j;
  }

  // ------------------------------------------------------------ Đọc

  static Future<LookupResult> lookup(String barcode) async {
    final j = await _get({'action': 'lookup', 'barcode': barcode});
    if (j['found'] != true) return const LookupResult(found: false);
    final p = Map<String, dynamic>.from(j['product'] as Map);
    return LookupResult(
      found: true,
      product: Product.fromJson(p),
      priceLe: priceValue(p['priceLe']) ?? 0,
      lots: [for (final l in j['lots'] as List) Lot.fromJson(Map<String, dynamic>.from(l as Map))],
    );
  }

  static Future<List<InventoryRow>> snapshot() async {
    final j = await _get({'action': 'snapshot'});
    return [for (final r in j['rows'] as List) InventoryRow.fromList(r as List)];
  }

  // ------------------------------------------------------------ Ghi

  /// Ghi một sản phẩm với nhiều date trong một lệnh. Kết quả theo thứ tự `lots`.
  /// [le] = hàng lẻ: dòng riêng, [price] là giá lẻ.
  static Future<List<WriteResult>> add({
    required String barcode,
    required String name,
    required int price,
    required List<NewLot> lots,
    bool le = false,
    bool confirmMerge = false,
  }) async {
    final j = await _post({
      'action': 'add', 'barcode': barcode, 'name': name, 'price': price, 'le': le,
      'lots': [for (final l in lots) l.toJson()], 'confirmMerge': confirmMerge,
    });
    return [for (final r in j['results'] as List) WriteResult.fromJson(Map<String, dynamic>.from(r as Map))];
  }

  static Future<WriteResult> adjust(String id, Expect expect, int delta) async => WriteResult.fromJson(
      _checked(await _post({'action': 'adjust', 'id': id, 'expect': expect.toJson(), 'delta': delta})));

  static Future<WriteResult> updateLot(String id, Expect expect, {String? hsd, int? qty, bool confirmMerge = false}) async =>
      WriteResult.fromJson(_checked(await _post({
        'action': 'updateLot', 'id': id, 'expect': expect.toJson(),
        'hsd': ?hsd, 'qty': ?qty, 'confirmMerge': confirmMerge,
      })));

  static Future<WriteResult> deleteLot(String id, Expect expect) async =>
      WriteResult.fromJson(_checked(await _post({'action': 'deleteLot', 'id': id, 'expect': expect.toJson()})));

  /// Sửa tên (mọi date, cả lốc và lẻ), giá lốc ([Product.price]) và giá lẻ ([priceLe], null = không đổi).
  /// Có mã vạch thì theo mã; không có thì theo tên cũ.
  static Future<WriteResult> updateProduct(Product old, Product updated, {int? priceLe}) async =>
      WriteResult.fromJson(await _post({
        'action': 'updateProduct', 'barcode': old.barcode, 'oldName': old.name,
        'name': updated.name, 'price': updated.price, 'priceLe': ?priceLe,
      }));

  /// Mở [count] lốc của dòng [id] thành hàng lẻ cùng date ([perPack] hộp / lốc).
  /// [priceLe] > 0 → đặt giá lẻ (dùng khi sản phẩm chưa có giá lẻ).
  static Future<WriteResult> openPack(String id, Expect expect, {required int perPack, int count = 1, int priceLe = 0}) async =>
      WriteResult.fromJson(_checked(await _post({
        'action': 'openPack', 'id': id, 'expect': expect.toJson(),
        'perPack': perPack, 'count': count, 'priceLe': priceLe,
      })));
}
