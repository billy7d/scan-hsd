// Bỏ dấu để tìm kiếm / so khớp: tiếng Việt (kể cả đ), Đức, Pháp, Hà Lan.

const GROUPS: Record<string, string> = {
  a: 'àáạảãâầấậẩẫăằắặẳẵäåā',
  e: 'èéẹẻẽêềếệểễëē',
  i: 'ìíịỉĩîïī',
  o: 'òóọỏõôồốộổỗơờớợởỡöøō',
  u: 'ùúụủũưừứựửữüûū',
  y: 'ỳýỵỷỹÿ',
  d: 'đ',
  c: 'ç',
  n: 'ñ',
  ss: 'ß',
  oe: 'œ',
  ae: 'æ',
};

const CHAR_MAP = new Map<string, string>();
for (const [base, chars] of Object.entries(GROUPS)) {
  for (const ch of chars) {
    CHAR_MAP.set(ch, base);
  }
}

/** Chữ thường, bỏ dấu, gộp khoảng trắng. `Bột ăn dặm vị Đào` → `bot an dam vi dao`. */
export function foldText(s: string): string {
  let out = '';
  for (const ch of s.toLowerCase()) {
    const code = ch.codePointAt(0) ?? 0;
    if (code >= 0x0300 && code <= 0x036f) continue;
    out += CHAR_MAP.get(ch) ?? ch;
  }
  return out.replace(/\s+/g, ' ').trim();
}

/** So sánh khoá trùng như server: không phân biệt hoa thường, bỏ khoảng trắng thừa (giữ dấu). */
export function normKey(s: string): string {
  return s.trim().replace(/\s+/g, ' ').toLowerCase();
}
