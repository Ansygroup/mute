// Latin words, said with Arabic sounds.
//
// The Arabic voice has no English phonemes: an English word inside an Arabic
// Sentence is dropped, and the owner hears a hole. Rewriting the word in Arabic
// Letters before it reaches the voice costs nothing, keeps one model and one voice,
// And the word is at least spoken.
//
// Known product names are spelled the way people write them; anything else falls back
// To letter-by-letter transliteration, which is right often enough for a name.
const KNOWN: Record<string, string> = {
  whatsapp: 'واتساب',
  whatsap: 'واتساب',
  google: 'جوجل',
  gmail: 'جيميل',
  youtube: 'يوتيوب',
  facebook: 'فيسبوك',
  instagram: 'انستجرام',
  telegram: 'تليجرام',
  twitter: 'تويتر',
  zoom: 'زوم',
  teams: 'تيمز',
  slack: 'سلاك',
  github: 'جيت هاب',
  chatgpt: 'شات جي بي تي',
  openai: 'اوبن ايه اي',
  claude: 'كلود',
  pdf: 'بي دي اف',
  api: 'ايه بي اي',
  url: 'يو ار ال',
  sms: 'اس ام اس',
  otp: 'او تي بي',
  iphone: 'ايفون',
  ipad: 'ايباد',
  android: 'اندرويد',
  windows: 'ويندوز',
  mac: 'ماك',
  excel: 'اكسل',
  word: 'وورد',
  powerpoint: 'باوربوينت',
  email: 'ايميل',
  online: 'اونلاين',
  wifi: 'واي فاي',
  bluetooth: 'بلوتوث',
  ok: 'اوكي',
  okr: 'او كي ار',
  kpi: 'كي بي اي',
  crm: 'سي ار ام',
  seo: 'اس اي او',
  vpn: 'في بي ان',
  usb: 'يو اس بي',
  gps: 'جي بي اس',
  ai: 'ايه اي',
  it: 'اي تي',
  hr: 'اتش ار',
  pr: 'بي ار',
  cv: 'سي في',
  ceo: 'سي اي او',
  cto: 'سي تي او',
  app: 'اب',
  apps: 'ابس',
  code: 'كود',
  server: 'سيرفر',
  cloud: 'كلاود',
  dashboard: 'داشبورد',
  design: 'ديزاين',
  startup: 'ستارتب',
  clinic: 'كلينك',
  dental: 'دنتال',
  smile: 'سمايل',
  care: 'كير',
  plus: 'بلس',
  center: 'سنتر',
  hotel: 'هوتيل',
  mall: 'مول',
  cafe: 'كافيه',
  coffee: 'كوفي',
  shop: 'شوب',
  store: 'ستور',
  brand: 'براند',
  marketing: 'ماركتنج',
  meeting: 'ميتنج',
  call: 'كول',
  link: 'لينك',
  file: 'فايل',
  update: 'ابديت',
  download: 'داونلود',
  upload: 'ابلود',
  login: 'لوجن',
  logout: 'لوج اوت',
  password: 'باسوورد',
  account: 'اكاونت',
  backup: 'باكب',
  cache: 'كاش',
  cookie: 'كوكي',
  deploy: 'ديبلوي',
  serverless: 'سيرفرليس',
  search: 'سيرش',
  invoice: 'انفويز',
  resume: 'ريزوميه',
  camera: 'كاميرا',
  video: 'فيديو',
  photo: 'فوتو',
  printer: 'برنتر',
  scanner: 'سكانر',
  model: 'موديل',
  message: 'ميسدج',
  reply: 'ريبلاي',
  group: 'جروب',
  chat: 'شات',
  voice: 'فويس',
  note: 'نوت',
  task: 'تاسك',
  project: 'بروجكت',
  team: 'تيم',
  client: 'كلاينت',
  budget: 'بادجت',
  price: 'برايس',
  order: 'اوردر',
  support: 'سبورت',
  service: 'سرفيس',
  delivery: 'دليفري',
  contract: 'كونتراكت',
  report: 'ريبورت',
  review: 'ريفيو',
  plan: 'بلان',
  trial: 'ترايال',
  subscription: 'سبسكربشن',
};

// Letter names, for an acronym: "PDF" is three letters, not a word.
const LETTER_NAMES: Record<string, string> = {
  a: 'إيه',
  b: 'بي',
  c: 'سي',
  d: 'دي',
  e: 'إي',
  f: 'إف',
  g: 'جي',
  h: 'إتش',
  i: 'آي',
  j: 'جيه',
  k: 'كيه',
  l: 'إل',
  m: 'إم',
  n: 'إن',
  o: 'أو',
  p: 'بي',
  q: 'كيو',
  r: 'آر',
  s: 'إس',
  t: 'تي',
  u: 'يو',
  v: 'في',
  w: 'دبليو',
  x: 'إكس',
  y: 'واي',
  z: 'زد',
};

/** An all-capitals run of three letters or fewer is spelled, not said. */
export function isAcronym(word: string): boolean {
  return /^[A-Z]{1,3}$/.test(word);
}

export function spellAcronym(word: string): string {
  return word
    .toLowerCase()
    .split('')
    .map((letter) => LETTER_NAMES[letter] ?? letter)
    .join(' ');
}

// Two letters that make one Arabic sound, longest first.
const DIGRAPHS: [string, string][] = [
  ['tch', 'تش'],
  ['sch', 'ش'],
  ['ch', 'تش'],
  ['sh', 'ش'],
  ['th', 'ث'],
  ['ph', 'ف'],
  ['kh', 'خ'],
  ['gh', 'غ'],
  ['ck', 'ك'],
  ['qu', 'كو'],
  ['oo', 'و'],
  ['ee', 'ي'],
  ['ea', 'ي'],
  ['ou', 'او'],
  ['ow', 'او'],
  ['ai', 'اي'],
  ['ay', 'اي'],
  ['ey', 'ي'],
  ['oa', 'و'],
];

const LETTERS: Record<string, string> = {
  a: 'ا',
  b: 'ب',
  c: 'ك',
  d: 'د',
  e: 'ي',
  f: 'ف',
  g: 'ج',
  h: 'ه',
  i: 'ي',
  j: 'ج',
  k: 'ك',
  l: 'ل',
  m: 'م',
  n: 'ن',
  o: 'و',
  p: 'ب',
  q: 'ك',
  r: 'ر',
  s: 'س',
  t: 'ت',
  u: 'و',
  v: 'ف',
  w: 'و',
  x: 'كس',
  y: 'ي',
  z: 'ز',
};

/** A Latin word written the way the Arabic voice can say it. */
export function latinToArabic(word: string): string {
  const lower = word.toLowerCase();
  const known = KNOWN[lower];
  if (known) return known;
  let out = '';
  let index = 0;
  while (index < lower.length) {
    const pair = DIGRAPHS.find((entry) => lower.startsWith(entry[0], index));
    if (pair) {
      out += pair[1];
      index += pair[0].length;
      continue;
    }
    const letter = lower[index]!;
    out += LETTERS[letter] ?? letter;
    index += 1;
  }
  // A word that starts with two letters (a doubled sound) reads better with one.
  return out.replace(/(.)\1+/g, '$1');
}

/**
 * Rewrite every Latin word in a sentence. Numbers and punctuation are untouched,
 * and a Latin run of two or more words keeps its word boundaries.
 */
export function transliterate(text: string): string {
  return text.replace(/[A-Za-z][A-Za-z0-9'’\-]*/g, (word) => {
    // An acronym keeps its known spelling if it has one ("PDF" is "بي دي إف"),
    // And is spelled letter by letter if it does not.
    if (isAcronym(word)) return KNOWN[word.toLowerCase()] ?? spellAcronym(word);
    return latinToArabic(word);
  });
}
