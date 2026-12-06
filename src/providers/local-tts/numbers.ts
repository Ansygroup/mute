// Reads digits as Modern Standard Arabic words before diacritization.
//
// This is a port of the reference front end that ships with the Arabic
// Tiny-voca model (code/numbers.py, Apache-2.0), so the same text gives the
// Same phonemes as the reference implementation. Cardinals use the masculine
// Nominative form without gender agreement, which is how numbers are usually
// Read aloud. Western and Arabic-Indic digits, thousands separators, decimals
// (فاصلة), percent (في المائة) and a leading minus (سالب) are handled.

const ONES = ['صفر', 'واحد', 'اثنان', 'ثلاثة', 'أربعة', 'خمسة', 'ستة', 'سبعة', 'ثمانية', 'تسعة'];
const TEENS = [
  'عشرة',
  'أحد عشر',
  'اثنا عشر',
  'ثلاثة عشر',
  'أربعة عشر',
  'خمسة عشر',
  'ستة عشر',
  'سبعة عشر',
  'ثمانية عشر',
  'تسعة عشر',
];
const TENS = ['', '', 'عشرون', 'ثلاثون', 'أربعون', 'خمسون', 'ستون', 'سبعون', 'ثمانون', 'تسعون'];
const HUNDREDS = [
  '',
  'مائة',
  'مئتان',
  'ثلاثمائة',
  'أربعمائة',
  'خمسمائة',
  'ستمائة',
  'سبعمائة',
  'ثمانمائة',
  'تسعمائة',
];
// Value, singular, dual, and the plural used for three to ten.
const SCALES: [number, string, string, string][] = [
  [1_000_000_000, 'مليار', 'ملياران', 'مليارات'],
  [1_000_000, 'مليون', 'مليونان', 'ملايين'],
  [1_000, 'ألف', 'ألفان', 'آلاف'],
];

const INDIC = '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹';
const ASCII = '01234567890123456789';

function belowThousand(value: number): string {
  const parts: string[] = [];
  const hundreds = Math.floor(value / 100);
  let rest = value % 100;
  if (hundreds) parts.push(HUNDREDS[hundreds]!);
  if (rest) {
    if (rest < 10) parts.push(ONES[rest]!);
    else if (rest < 20) parts.push(TEENS[rest - 10]!);
    else {
      const tens = Math.floor(rest / 10);
      const ones = rest % 10;
      parts.push(ones ? `${ONES[ones]!} و${TENS[tens]!}` : TENS[tens]!);
    }
  }
  return parts.join(' و');
}

export function numberWords(value: number): string {
  if (value === 0) return ONES[0]!;
  if (value >= 1_000_000_000_000)
    return [...String(value)].map((digit) => ONES[Number(digit)]!).join(' ');
  const parts: string[] = [];
  let rest = value;
  for (const [scale, one, two, few] of SCALES) {
    const count = Math.floor(rest / scale);
    rest %= scale;
    if (!count) continue;
    if (count === 1) parts.push(one);
    else if (count === 2) parts.push(two);
    else if (count <= 10) parts.push(`${belowThousand(count)} ${few}`);
    else parts.push(`${belowThousand(count)} ${one}`);
  }
  if (rest) parts.push(belowThousand(rest));
  return parts.join(' و');
}

const NUMBER = /(-?)(\d{1,3}(?:[,٬]\d{3})+|\d+)(?:[.٫](\d+))?(\s*[%٪])?/;

function read(match: RegExpMatchArray): string {
  const sign = match[1] ?? '';
  const whole = match[2] ?? '0';
  const fraction = match[3];
  const percent = match[4];
  let out = numberWords(Number(whole.replace(/[,٬]/g, '')));
  if (fraction) {
    out +=
      ' فاصلة ' +
      (fraction.startsWith('0')
        ? [...fraction].map((digit) => ONES[Number(digit)]!).join(' ')
        : numberWords(Number(fraction)));
  }
  if (sign) out = 'سالب ' + out;
  if (percent) out += ' في المائة';
  return ` ${out} `;
}

export function expandNumbers(text: string): string {
  const ascii = [...text]
    .map((character) => {
      const index = INDIC.indexOf(character);
      return index >= 0 ? ASCII[index]! : character;
    })
    .join('');
  return ascii
    .replace(new RegExp(NUMBER.source, 'g'), (match) => read(match.match(NUMBER)!))
    .replace(/[ \t]+/g, ' ')
    .trim();
}
