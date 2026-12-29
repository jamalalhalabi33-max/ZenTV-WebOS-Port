/**
 * 1:1 TypeScript port of Android ZenTV's FootballLogosCcRepository.kt.
 * Backed by `https://github.com/julianYaman/football-logos` (`catalog.fallback.json`).
 * Resolves clubs and national teams to exact `assets.football-logos.cc` 512×512 transparent PNG URLs
 * (`${assetBase}/${countrySlug}/512x512/${slug}.${hash}.png`).
 */

export const FOOTBALL_LOGOS_CATALOG_URLS = [
  'https://raw.githubusercontent.com/julianYaman/football-logos/main/src/catalog.fallback.json',
  'https://cdn.jsdelivr.net/gh/julianYaman/football-logos@main/src/catalog.fallback.json',
];

export const FOOTBALL_LOGOS_ASSET_BASE = 'https://assets.football-logos.cc/logos';
export const FOOTBALL_LOGOS_DEFAULT_SIZE = '512x512';

const CLUB_DESCRIPTOR_RE =
  /\b(?:fc|sc|cf|ac|afc|sfc|rsc|fsc|sk|jk|fk|bk|cd|ud|rc|rcd|as|us|ss|ogc|hsc|sv|fsv|tsg|vfb|vfl|rb|bsc|gnk|club|de|del|la|le|les|du|des|da|do|of|the|and|sports?|sporting|sportive|football|futebol|futbol)\b/gi;

const SQUAD_WOMEN_TOKENS = new Set([
  'women', 'womens', 'ladies', 'feminine', 'feminin', 'femenino', 'frauen', 'wfc',
]);

const SQUAD_YOUTH_TOKENS = new Set([
  'u17', 'u18', 'u19', 'u20', 'u21', 'u23', 'ii', 'b', 'youth', 'reserves', 'reserve', 'atletico', 'castilla', 'jong',
]);

const STRICT_YOUTH_TOKENS = new Set([
  'u17', 'u18', 'u19', 'u20', 'u21', 'u23', 'ii', 'b', 'youth', 'reserves', 'reserve', 'castilla', 'jong',
]);

const SLUG_YOUTH_TOKENS = new Set([
  'u17', 'u18', 'u19', 'u20', 'u21', 'u23', 'ii', 'youth', 'reserves', 'reserve',
]);

const GENERIC_TOKENS = new Set([
  'al', 'el', 'fc', 'sc', 'cf', 'ac', 'as', 'us', 'rc', 'cd', 'ud', 'ss', 'afc', 'sfc', 'pfc',
  'city', 'united', 'utd', 'town', 'rovers', 'wanderers', 'albion', 'athletic', 'atletico',
  'real', 'sporting', 'olympique', 'olympic', 'saint', 'st', 'club', 'deportivo', 'racing',
  'red', 'star', 'black', 'white', 'royal', 'union', 'dynamo', 'dinamo', 'inter', 'port',
  'west', 'east', 'north', 'south', 'new', 'san', 'santa', 'de', 'la', 'le', 'les',
]);

const SPONSOR_PREFIXES = [
  'corendon ', 'ram ', 'bitexen ', 'yukatel ', 'tümosan ', 'tumosan ', 'tuzla ', 'ikas ',
  'bellona ', 'atakas ', 'atakaş ', 'net global ', 'onvo ', 'çaykur ', 'caykur ',
  'ems yapi ', 'ems yapı ', 'siltaş yapı ', 'mke ', 'gazişehir ', 'arabam com ',
  'vavacars ', 'fraport tav ', 'hangikredi ', 'demiroren ',
];

const COUNTRY_CODE_MAP: Record<string, string> = {
  KSA: 'saudi-arabia', SAU: 'saudi-arabia',
  QAT: 'qatar',
  UAE: 'uae', ARE: 'uae',
  EGY: 'egypt',
  MAR: 'morocco', MOR: 'morocco',
  TUN: 'tunisia',
  ALG: 'algeria', DZA: 'algeria',
  IRQ: 'iraq',
  JOR: 'jordan',
  BHR: 'bahrain',
  OMA: 'oman', OMN: 'oman',
  KUW: 'kuwait', KWT: 'kuwait',
  IRN: 'iran',
  UZB: 'uzbekistan',
  JPN: 'japan',
  KOR: 'south-korea',
  CHN: 'china',
  THA: 'thailand',
  MAS: 'malaysia', MYS: 'malaysia',
  SGP: 'singapore', SIN: 'singapore',
  HKG: 'hong-kong',
  IDN: 'indonesia', INA: 'indonesia',
  VIE: 'vietnam', VNM: 'vietnam',
  CAM: 'cambodia', KHM: 'cambodia',
  IND: 'india',
  AUS: 'australia',
  TKM: 'turkmenistan',
  RSA: 'south-africa', ZAF: 'south-africa',
  TAN: 'tanzania', TZA: 'tanzania',
  ZAM: 'zambia', ZMB: 'zambia',
  GUI: 'guinea', GIN: 'guinea',
  MLI: 'mali',
  CMR: 'cameroon',
  MOZ: 'mozambique',
  ANG: 'angola', AGO: 'angola',
  RDC: 'dr-congo', COD: 'dr-congo', DRC: 'dr-congo',
  MRT: 'mauritania', MTN: 'mauritania',
  TGO: 'togo', TOG: 'togo',
  LBY: 'libya',
  SUD: 'sudan', SDN: 'sudan',
  NGA: 'nigeria', SEN: 'senegal', GHA: 'ghana', CIV: 'ivory-coast',
  ENG: 'england', GBR: 'england',
  ESP: 'spain',
  FRA: 'france',
  TUR: 'turkey',
  GER: 'germany', DEU: 'germany',
  ITA: 'italy',
  POR: 'portugal', PRT: 'portugal',
  NED: 'netherlands', NLD: 'netherlands',
  SCO: 'scotland',
  BEL: 'belgium',
  SUI: 'switzerland', AUT: 'austria',
  BRA: 'brazil', ARG: 'argentina', MEX: 'mexico', USA: 'usa',
};

const ASIA_COUNTRIES = new Set([
  'saudi-arabia', 'qatar', 'uae', 'iran', 'iraq', 'jordan', 'uzbekistan', 'japan',
  'south-korea', 'china', 'thailand', 'malaysia', 'singapore', 'hong-kong',
  'indonesia', 'vietnam', 'cambodia', 'india', 'australia', 'bahrain', 'oman',
  'kuwait', 'turkmenistan', 'syria', 'lebanon', 'palestine', 'yemen',
]);

const AFRICA_COUNTRIES = new Set([
  'egypt', 'morocco', 'tunisia', 'algeria', 'south-africa', 'tanzania', 'angola',
  'zambia', 'guinea', 'mali', 'mozambique', 'cameroon', 'dr-congo', 'mauritania',
  'togo', 'sudan', 'libya', 'nigeria', 'senegal', 'ghana', 'ivory-coast', 'kenya',
  'ethiopia', 'uganda', 'zimbabwe', 'gabon', 'botswana', 'namibia', 'congo', 'benin',
]);

const VERIFIED_ALIASES: Record<string, [string, string]> = {
  // England
  'brighton hove albion': ['england', 'brighton'],
  'brighton and hove albion': ['england', 'brighton'],
  'brighton': ['england', 'brighton'],
  'ipswich town': ['england', 'ipswich'],
  'newcastle united': ['england', 'newcastle'],
  'tottenham hotspur': ['england', 'tottenham'],
  'spurs': ['england', 'tottenham'],
  'west ham united': ['england', 'west-ham'],
  'wolverhampton wanderers': ['england', 'wolves'],
  'wolves': ['england', 'wolves'],
  'man city': ['england', 'manchester-city'],
  'man utd': ['england', 'manchester-united'],
  'man united': ['england', 'manchester-united'],
  'nottm forest': ['england', 'nottingham-forest'],
  'wrexham': ['england', 'wrexham'],
  'wrexham afc': ['england', 'wrexham'],
  'accrington stanley': ['england', 'accrington'],
  'shrewsbury town': ['england', 'shrewsbury'],
  'birmingham city': ['england', 'birmingham'],
  'bolton wanderers': ['england', 'bolton'],
  // France
  'psg': ['france', 'paris-saint-germain'],
  'paris sg': ['france', 'paris-saint-germain'],
  'paris saint germain': ['france', 'paris-saint-germain'],
  'le havre': ['france', 'le-havre-ac'],
  'havre ac': ['france', 'le-havre-ac'],
  'havre': ['france', 'le-havre-ac'],
  'rc lens': ['france', 'rc-lens'],
  'lens': ['france', 'rc-lens'],
  'as monaco': ['france', 'as-monaco'],
  'monaco': ['france', 'as-monaco'],
  'olympique marseille': ['france', 'marseille'],
  'olympique de marseille': ['france', 'marseille'],
  'olympique lyonnais': ['france', 'lyon'],
  'lyon': ['france', 'lyon'],
  'rc strasbourg': ['france', 'rc-strasbourg-alsace'],
  'rc strasbourg alsace': ['france', 'rc-strasbourg-alsace'],
  'strasbourg': ['france', 'rc-strasbourg-alsace'],
  'fc metz': ['france', 'fc-metz'],
  'metz': ['france', 'fc-metz'],
  'stade de reims': ['france', 'stade-de-reims'],
  'reims': ['france', 'stade-de-reims'],
  'stade lavallois': ['france', 'stade-lavallois'],
  'laval': ['france', 'stade-lavallois'],
  'rodez af': ['france', 'rodez-af'],
  'rodez': ['france', 'rodez-af'],
  'nancy': ['france', 'nancy'],
  'as nancy': ['france', 'nancy'],
  'red star': ['france', 'red-star-fc'],
  'red star fc': ['france', 'red-star-fc'],
  'st etienne': ['france', 'as-saint-etienne'],
  'saint etienne': ['france', 'as-saint-etienne'],
  'as saint etienne': ['france', 'as-saint-etienne'],
  'stvsetienne': ['france', 'as-saint-etienne'],
  'la st pierre de milizac': ['france', 'saint-pierre-milizac-pays-iroise'],
  'st pierre de milizac': ['france', 'saint-pierre-milizac-pays-iroise'],
  'saint pierre milizac': ['france', 'saint-pierre-milizac-pays-iroise'],
  'le mans': ['france', 'le-mans'],
  // Spain
  'alaves': ['spain', 'deportivo'],
  'deportivo alaves': ['spain', 'deportivo'],
  'athletic bilbao': ['spain', 'athletic-club'],
  'athletic club': ['spain', 'athletic-club'],
  'celta de vigo': ['spain', 'celta'],
  'celta vigo': ['spain', 'celta'],
  'deportivo de a coruna': ['spain', 'deportivo-la-coruna'],
  'deportivo la coruna': ['spain', 'deportivo-la-coruna'],
  'racing de santander': ['spain', 'racing'],
  'racing santander': ['spain', 'racing'],
  'atletico de madrid': ['spain', 'atletico-madrid'],
  'atletico madrid': ['spain', 'atletico-madrid'],
  // Turkey
  'corendon alanyaspor': ['turkey', 'alanyaspor'],
  'caykur rizespor': ['turkey', 'rizespor'],
  // MENA & Africa
  'al ahli saudi': ['saudi-arabia', 'al-ahli'],
  'al ahli saudi fc': ['saudi-arabia', 'al-ahli'],
  'al nassr club': ['saudi-arabia', 'al-nassr'],
  'al hilal sfc': ['saudi-arabia', 'al-hilal'],
  'al ittihad club': ['saudi-arabia', 'al-ittihad'],
  'al qadsiah club': ['saudi-arabia', 'al-qadsiah'],
  'al taawoun fc': ['saudi-arabia', 'al-taawoun'],
  'al ahli tripoli': ['libya', 'al-ahli-tripoli'],
  'al gharafa': ['qatar', 'al-gharafa'],
  'al sadd': ['qatar', 'al-sadd'],
  'al rayyan': ['qatar', 'al-rayyan'],
  'al duhail': ['qatar', 'al-duhail'],
  'al arabi': ['qatar', 'al-arabi'],
  'al shamal': ['qatar', 'al-shamal'],
  'shabab al ahli': ['uae', 'shabab-al-ahli'],
  'shabab al ahli dubai': ['uae', 'shabab-al-ahli'],
  'al wasl': ['uae', 'al-wasl'],
  'al ain': ['uae', 'al-ain'],
  'al jazira': ['uae', 'al-jazira'],
  'al hussein': ['jordan', 'al-hussein-irbid'],
  'al hussein irbid': ['jordan', 'al-hussein-irbid'],
  'esperance': ['tunisia', 'esperance'],
  'esperance sportive de tunis': ['tunisia', 'esperance'],
  'est': ['tunisia', 'esperance'],
  'rs berkane': ['morocco', 'rs-berkane'],
  'rsb': ['morocco', 'rs-berkane'],
  'raja casablanca': ['morocco', 'raja-casablanca'],
  'wydad casablanca': ['morocco', 'wydad'],
  'far rabat': ['morocco', 'as-far'],
  'as far': ['morocco', 'as-far'],
  'cr belouizdad': ['algeria', 'cr-belouizdad'],
  'belouizdad': ['algeria', 'cr-belouizdad'],
  'mc alger': ['algeria', 'mc-alger'],
  'usm alger': ['algeria', 'usm-alger'],
  'usma': ['algeria', 'usm-alger'],
  'orlando pirates': ['south-africa', 'orlando-pirates'],
  'opfc': ['south-africa', 'orlando-pirates'],
  'mamelodi sundowns': ['south-africa', 'mamelodi-sundowns'],
  'durban city': ['south-africa', 'durban-city'],
  'durban city fc': ['south-africa', 'durban-city'],
  'atletico petroleos': ['angola', 'petro-de-luanda'],
  'petro de luanda': ['angola', 'petro-de-luanda'],
  'petro luanda': ['angola', 'petro-de-luanda'],
  'apl': ['angola', 'petro-de-luanda'],
  'cd 1 agosto': ['angola', 'primeiro-de-agosto'],
  'cd primeiro de agosto': ['angola', 'primeiro-de-agosto'],
  'primeiro de agosto': ['angola', 'primeiro-de-agosto'],
  'young africans': ['tanzania', 'young-africans'],
  'yanga': ['tanzania', 'young-africans'],
  'simba': ['tanzania', 'simba-sc'],
  'simba sc': ['tanzania', 'simba-sc'],
  'azam': ['tanzania', 'azam-fc'],
  'singida black stars': ['tanzania', 'singida-black-stars'],
  'horoya': ['guinea', 'horoya-ac'],
  'horoya ac': ['guinea', 'horoya-ac'],
  'as real de bamako': ['mali', 'real-bamako'],
  'real de bamako': ['mali', 'real-bamako'],
  'black bulls': ['mozambique', 'black-bulls'],
  'lack bulls': ['mozambique', 'black-bulls'],
  'nouadhibou': ['mauritania', 'fc-nouadhibou'],
  'fc nouadhibou': ['mauritania', 'fc-nouadhibou'],
  'asko de kara': ['togo', 'asko-kara'],
  'asko kara': ['togo', 'asko-kara'],
  'pyramids': ['egypt', 'pyramids'],
  'zamalek': ['egypt', 'zamalek'],
  'club africain': ['tunisia', 'club-africain'],
  'cs sfaxien': ['tunisia', 'cs-sfaxien'],
  // Asia & Oceania
  'beijing': ['china', 'beijing-guoan'],
  'beijing fc': ['china', 'beijing-guoan'],
  'beijing guoan': ['china', 'beijing-guoan'],
  'shanghai port': ['china', 'shanghai-port'],
  'shanghai shenhua': ['china', 'shanghai-shenhua'],
  'neftchi': ['uzbekistan', 'neftchi-fergana'],
  'pfc neftchi': ['uzbekistan', 'neftchi-fergana'],
  'nasaf': ['uzbekistan', 'nasaf'],
  'pfc nasaf': ['uzbekistan', 'nasaf'],
  'pakhtakor': ['uzbekistan', 'pakhtakor'],
  'seoul': ['south-korea', 'fc-seoul'],
  'fc seoul': ['south-korea', 'fc-seoul'],
  'jeonbuk hyundai motors': ['south-korea', 'jeonbuk'],
  'jeonbuk hyundai motors fc': ['south-korea', 'jeonbuk'],
  'fc pohang steelers': ['south-korea', 'pohang-steelers'],
  'daejeon hana citizen': ['south-korea', 'daejeon-hana-citizen'],
  'gangwon': ['south-korea', 'gangwon-fc'],
  'fc machida zelvia': ['japan', 'machida-zelvia'],
  'kyoto sanga': ['japan', 'kyoto-sanga'],
  'kyoto sanga f c': ['japan', 'kyoto-sanga'],
  'kashima antlers': ['japan', 'kashima-antlers'],
  'kashiwa reysol': ['japan', 'kashiwa-reysol'],
  'vissel kobe': ['japan', 'vissel-kobe'],
  'gamba osaka': ['japan', 'gamba-osaka'],
  'the cong viettel': ['vietnam', 'viettel'],
  'the cong viettel fc': ['vietnam', 'viettel'],
  'viettel': ['vietnam', 'viettel'],
  'east bengal': ['india', 'east-bengal-fc'],
  'east bengal fc': ['india', 'east-bengal-fc'],
  'johor darul tazim': ['malaysia', 'johor-darul-tazim'],
  'johor darul tazim fc': ['malaysia', 'johor-darul-tazim'],
  'kuching city': ['malaysia', 'kuching-city-fc'],
  'lion city sailors': ['singapore', 'lion-city-sailors'],
  'tampines rovers': ['singapore', 'tampines-rovers'],
  'kitchee': ['hong-kong', 'kitchee'],
  'tai po': ['hong-kong', 'tai-po'],
  'bg pathum united': ['thailand', 'bg-pathum-united'],
  'buriram united': ['thailand', 'buriram-united'],
  'port': ['thailand', 'port-fc'],
  'persib bandung': ['indonesia', 'persib-bandung'],
  'phnom penh crown': ['cambodia', 'phnom-penh-crown'],
  'adelaide united': ['australia', 'adelaide-united'],
  'melbourne victory': ['australia', 'melbourne-victory'],
  'newcastle jets': ['australia', 'newcastle-jets'],
  'gol gohar': ['iran', 'gol-gohar'],
  'esteghlal': ['iran', 'esteghlal'],
  'tractor': ['iran', 'tractor'],
};

const COUNTRY_SCOPED_ALIASES: Record<string, string> = {
  'saudi-arabia|al ahli': 'al-ahli',
  'saudi-arabia|al hilal': 'al-hilal',
  'saudi-arabia|al ittihad': 'al-ittihad',
  'saudi-arabia|al nassr': 'al-nassr',
  'saudi-arabia|al qadsiah': 'al-qadsiah',
  'saudi-arabia|al taawoun': 'al-taawoun',
  'qatar|al ahli': 'al-ahli',
  'qatar|al arabi': 'al-arabi',
  'qatar|al sadd': 'al-sadd',
  'qatar|al gharafa': 'al-gharafa',
  'qatar|al rayyan': 'al-rayyan',
  'qatar|al shamal': 'al-shamal',
  'egypt|al ahly': 'al-ahly',
  'egypt|zamalek': 'zamalek',
  'egypt|pyramids': 'pyramids',
  'uae|al wahda': 'al-wahda',
  'uae|al wasl': 'al-wasl',
  'uae|al ain': 'al-ain',
  'uae|al jazira': 'al-jazira',
  'jordan|al faisaly': 'al-faisaly',
  'jordan|al hussein': 'al-hussein-irbid',
  'england|liverpool': 'liverpool',
  'england|everton': 'everton',
};

const CONFLICT_PAIRS: Array<[string, string]> = [
  ['city', 'united'],
  ['madrid', 'sociedad'],
  ['inter', 'milan'],
  ['shabab', 'al ahli'],
  ['sporting', 'benfica'],
  ['guoan', 'renhe'],
  ['shenhua', 'port'],
  ['victory', 'city'],
  ['wednesday', 'united'],
  ['forest', 'county'],
  ['palace', 'rangers'],
  ['hotspur', 'rovers'],
  ['albion', 'villa'],
];

export interface FootballLogoCatalogEntry {
  countrySlug: string;
  countryIso2: string;
  slug: string;
  name: string;
  hash: string;
  league: string;
  normName: string;
  cleanName: string;
  normSlug: string;
  isWomen: boolean;
  isYouthOrReserve: boolean;
  tokens: string[];
}

export interface FootballLogoCatalogIndex {
  assetBase: string;
  totalEntries: number;
  byCountryAndSlug: Map<string, FootballLogoCatalogEntry>;
  byNormName: Map<string, FootballLogoCatalogEntry[]>;
  byCleanName: Map<string, FootballLogoCatalogEntry[]>;
  byNormSlug: Map<string, FootballLogoCatalogEntry[]>;
  byCountry: Map<string, FootballLogoCatalogEntry[]>;
  byToken: Map<string, FootballLogoCatalogEntry[]>;
}

export function buildFootballLogoAssetUrl(
  entry: Pick<FootballLogoCatalogEntry, 'countrySlug' | 'slug' | 'hash'>,
  assetBase = FOOTBALL_LOGOS_ASSET_BASE,
  size = FOOTBALL_LOGOS_DEFAULT_SIZE
): string {
  return `${assetBase}/${entry.countrySlug}/${size}/${entry.slug}.${entry.hash}.png`;
}

export function unescapeHtmlEntities(input: string): string {
  if (!input || !input.includes('&')) return input;
  let s = input
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&#039;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ');
  s = s.replace(/&#(x?[0-9a-fA-F]+);/g, (full, raw) => {
    const code = raw[0] === 'x' || raw[0] === 'X'
      ? parseInt(raw.slice(1), 16)
      : parseInt(raw, 10);
    if (code >= 32 && code <= 0x10ffff) {
      try {
        return String.fromCodePoint(code);
      } catch {
        return full;
      }
    }
    return full;
  });
  return s;
}

export function normalizeLogoTeamText(input: string): string {
  if (!input) return '';
  let s = unescapeHtmlEntities(input)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  s = s
    .replace(/\u0131/g, 'i')
    .replace(/\u00df/g, 'ss')
    .replace(/\u00e6/g, 'ae')
    .replace(/\u0153/g, 'oe')
    .replace(/\u00f8/g, 'o')
    .replace(/\u0142/g, 'l')
    .replace(/\u0111/g, 'd')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return s;
}

function stripClubDescriptors(norm: string): string {
  if (!norm) return '';
  return norm.replace(CLUB_DESCRIPTOR_RE, ' ').replace(/\s+/g, ' ').trim();
}

function stripSponsorPrefix(norm: string): string {
  for (let i = 0; i < SPONSOR_PREFIXES.length; i++) {
    const cleanPrefix = normalizeLogoTeamText(SPONSOR_PREFIXES[i]);
    if (cleanPrefix && norm.startsWith(`${cleanPrefix} `)) {
      const stripped = norm.slice(cleanPrefix.length + 1).trim();
      if (stripped.length >= 4) return stripped;
    }
  }
  return norm;
}

function stripJammedLeagueSuffix(raw: string): string {
  const idx = raw.indexOf(' -');
  if (idx >= 3) {
    const tail = raw.slice(idx + 2).toLowerCase();
    if (
      tail.includes('ligue') || tail.includes('league') || tail.includes('laliga') ||
      tail.includes('cup') || tail.includes('efl') || tail.includes('week') || tail.includes('md')
    ) {
      return raw.slice(0, idx).trim();
    }
  }
  return raw;
}

export function extractCountrySlugFromParens(raw: string): string | null {
  const re = /\(([^)]*)\)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw)) !== null) {
    const code = m[1].trim().toUpperCase();
    if (COUNTRY_CODE_MAP[code]) return COUNTRY_CODE_MAP[code];
  }
  return null;
}

export function inferCountryFromCompetition(competition: string): string | null {
  if (!competition) return null;
  const lower = competition.toLowerCase();
  if (
    lower.includes('english premier') || lower.includes('efl') || lower.includes('skybet') ||
    lower.includes('fa cup') || lower.includes('carabao') || lower.includes('championship')
  ) return 'england';
  if (
    lower.includes('spanish laliga') || lower.includes('la liga') || lower.includes('laliga') ||
    lower.includes('copa del rey') || lower.includes('segunda')
  ) return 'spain';
  if (
    lower.includes('french ligue') || lower.includes('ligue 1') || lower.includes('ligue 2') ||
    lower.includes('french cup') || lower.includes('coupe de france')
  ) return 'france';
  if (lower.includes('turkish super') || lower.includes('super lig') || lower.includes('süper lig')) return 'turkey';
  if (lower.includes('serie a') || lower.includes('coppa italia')) return 'italy';
  if (lower.includes('bundesliga') || lower.includes('dfb')) return 'germany';
  if (lower.includes('saudi pro')) return 'saudi-arabia';
  if (lower.includes('egyptian premier')) return 'egypt';
  if (lower.includes('qatar stars')) return 'qatar';
  if (lower.includes('uae pro')) return 'uae';
  if (lower.includes('botola')) return 'morocco';
  if (lower.includes('scottish')) return 'scotland';
  if (lower.includes('eredivisie')) return 'netherlands';
  if (lower.includes('primeira liga') || lower.includes('liga portugal')) return 'portugal';
  return null;
}

export function inferRegionCountries(competition: string): Set<string> | null {
  if (!competition) return null;
  const lower = competition.toLowerCase();
  if (lower.includes('afc champions') || lower.includes('afc cup')) return ASIA_COUNTRIES;
  if (lower.includes('caf champions') || lower.includes('caf confederation')) return AFRICA_COUNTRIES;
  return null;
}

function hasYouthOrReserveMarker(nameTokens: string[], slugTokens: string[], normName: string): boolean {
  if (normName === 'atletico madrid' || normName.startsWith('atletico ')) {
    return nameTokens.some((t) => STRICT_YOUTH_TOKENS.has(t));
  }
  return nameTokens.some((t) => SQUAD_YOUTH_TOKENS.has(t)) || slugTokens.some((t) => SLUG_YOUTH_TOKENS.has(t));
}

function hasConflictingClubModifier(a: string, b: string): boolean {
  const aTokens = new Set(a.split(' '));
  const bTokens = new Set(b.split(' '));
  for (let i = 0; i < CONFLICT_PAIRS.length; i++) {
    const [x, y] = CONFLICT_PAIRS[i];
    if ((aTokens.has(x) && bTokens.has(y)) || (aTokens.has(y) && bTokens.has(x))) {
      return true;
    }
  }
  const directional = ['north', 'south', 'east', 'west'];
  const dA = directional.filter((d) => aTokens.has(d));
  const dB = directional.filter((d) => bTokens.has(d));
  if (dA.length > 0 && dB.length > 0 && dA.join('|') !== dB.join('|')) return true;
  return false;
}

export function jaroWinkler(s1: string, s2: string): number {
  const l1 = s1.length;
  const l2 = s2.length;
  if (l1 === 0 && l2 === 0) return 1.0;
  if (l1 === 0 || l2 === 0) return 0.0;
  const matchDist = Math.max(0, Math.floor(Math.max(l1, l2) / 2) - 1);
  const m1 = new Uint8Array(l1);
  const m2 = new Uint8Array(l2);
  let matches = 0;
  for (let i = 0; i < l1; i++) {
    const start = Math.max(0, i - matchDist);
    const end = Math.min(i + matchDist + 1, l2);
    for (let j = start; j < end; j++) {
      if (m2[j] || s1[i] !== s2[j]) continue;
      m1[i] = 1;
      m2[j] = 1;
      matches++;
      break;
    }
  }
  if (matches === 0) return 0.0;
  let t = 0;
  let k = 0;
  for (let i = 0; i < l1; i++) {
    if (!m1[i]) continue;
    while (!m2[k]) k++;
    if (s1[i] !== s2[k]) t += 1;
    k++;
  }
  const m = matches;
  const jaro = (m / l1 + m / l2 + (m - t / 2) / m) / 3;
  let prefix = 0;
  const maxPrefix = Math.min(4, Math.min(l1, l2));
  while (prefix < maxPrefix && s1[prefix] === s2[prefix]) prefix++;
  return jaro + prefix * 0.1 * (1 - jaro);
}

function pushMapArray<K, V>(map: Map<K, V[]>, key: K, val: V): void {
  const existing = map.get(key);
  if (existing) existing.push(val);
  else map.set(key, [val]);
}

export function loadFootballLogosCatalogFromJson(jsonText: string): FootballLogoCatalogIndex {
  const root = JSON.parse(jsonText) as {
    assetBase?: string;
    countries?: Record<string, { iso2?: string; clubs?: Record<string, { name?: string; hash?: string; league?: string }> }>;
  };
  const assetBase = String(root.assetBase || FOOTBALL_LOGOS_ASSET_BASE).replace(/\/+$/, '') || FOOTBALL_LOGOS_ASSET_BASE;
  const countriesObj = root.countries || {};

  const byCountryAndSlug = new Map<string, FootballLogoCatalogEntry>();
  const byNormName = new Map<string, FootballLogoCatalogEntry[]>();
  const byCleanName = new Map<string, FootballLogoCatalogEntry[]>();
  const byNormSlug = new Map<string, FootballLogoCatalogEntry[]>();
  const byCountry = new Map<string, FootballLogoCatalogEntry[]>();
  const byToken = new Map<string, FootballLogoCatalogEntry[]>();
  let total = 0;

  const countryKeys = Object.keys(countriesObj);
  for (let ci = 0; ci < countryKeys.length; ci++) {
    const countrySlug = countryKeys[ci];
    const cObj = countriesObj[countrySlug];
    if (!cObj || !cObj.clubs) continue;
    const iso2 = String(cObj.iso2 || '').toLowerCase();
    const countryList: FootballLogoCatalogEntry[] = [];
    byCountry.set(countrySlug, countryList);

    const clubKeys = Object.keys(cObj.clubs);
    for (let ki = 0; ki < clubKeys.length; ki++) {
      const slug = clubKeys[ki];
      const clObj = cObj.clubs[slug];
      if (!clObj) continue;
      const hash = String(clObj.hash || '').trim();
      if (!hash) continue;
      const rawName = unescapeHtmlEntities(String(clObj.name || slug.replace(/-/g, ' ')));
      const league = String(clObj.league || '');
      const normName = normalizeLogoTeamText(rawName);
      const cleanName = stripClubDescriptors(normName);
      const normSlug = normalizeLogoTeamText(slug.replace(/-/g, ' '));
      const nameTokens = normName ? normName.split(' ').filter(Boolean) : [];
      const slugTokens = normSlug ? normSlug.split(' ').filter(Boolean) : [];
      const isWomen = nameTokens.some((t) => SQUAD_WOMEN_TOKENS.has(t)) || slugTokens.some((t) => SQUAD_WOMEN_TOKENS.has(t));
      const isYouthOrReserve = hasYouthOrReserveMarker(nameTokens, slugTokens, normName);
      const tokSeen = new Set<string>();
      const sigTokens: string[] = [];
      if (cleanName) {
        const parts = cleanName.split(' ');
        for (let pi = 0; pi < parts.length; pi++) {
          const tok = parts[pi];
          if (tok.length >= 2 && !GENERIC_TOKENS.has(tok) && !tokSeen.has(tok)) {
            tokSeen.add(tok);
            sigTokens.push(tok);
          }
        }
      }

      const entry: FootballLogoCatalogEntry = {
        countrySlug,
        countryIso2: iso2,
        slug,
        name: rawName,
        hash,
        league,
        normName,
        cleanName,
        normSlug,
        isWomen,
        isYouthOrReserve,
        tokens: sigTokens,
      };
      byCountryAndSlug.set(`${countrySlug}|${slug}`, entry);
      countryList.push(entry);
      if (normName) pushMapArray(byNormName, normName, entry);
      if (cleanName) pushMapArray(byCleanName, cleanName, entry);
      if (normSlug) pushMapArray(byNormSlug, normSlug, entry);
      for (let ti = 0; ti < sigTokens.length; ti++) {
        pushMapArray(byToken, sigTokens[ti], entry);
      }
      total++;
    }
  }

  return {
    assetBase,
    totalEntries: total,
    byCountryAndSlug,
    byNormName,
    byCleanName,
    byNormSlug,
    byCountry,
    byToken,
  };
}

function pickBestFuzzy(
  eligible: FootballLogoCatalogEntry[],
  cleanRaw: string,
  queryTokens: string[]
): FootballLogoCatalogEntry | null {
  if (!eligible.length || cleanRaw.length < 3) return null;

  if (queryTokens.length > 0) {
    const fullTokenMatches = eligible.filter((entry) =>
      entry.tokens.length > 0 &&
      queryTokens.every((qt) => entry.tokens.includes(qt)) &&
      entry.tokens.every((et) => queryTokens.includes(et))
    );
    if (fullTokenMatches.length === 1) return fullTokenMatches[0];

    const subsetMatches = eligible.filter((entry) =>
      entry.tokens.length > 0 && queryTokens.every((qt) => entry.tokens.includes(qt))
    );
    if (subsetMatches.length === 1 && !hasConflictingClubModifier(cleanRaw, subsetMatches[0].cleanName)) {
      return subsetMatches[0];
    }
  }

  let best: FootballLogoCatalogEntry | null = null;
  let bestScore = 0;
  let secondScore = 0;
  const compactQuery = cleanRaw.replace(/ /g, '');
  for (let i = 0; i < eligible.length; i++) {
    const entry = eligible[i];
    if (entry.cleanName.length < 4) continue;
    const compactEntry = entry.cleanName.replace(/ /g, '');
    if (Math.abs(compactQuery.length - compactEntry.length) > 4) continue;
    if (compactQuery[0] !== compactEntry[0]) continue;
    const sim = jaroWinkler(compactQuery, compactEntry);
    if (sim > bestScore) {
      secondScore = bestScore;
      bestScore = sim;
      best = entry;
    } else if (sim > secondScore) {
      secondScore = sim;
    }
  }

  if (best && bestScore >= 0.91 && bestScore - secondScore >= 0.04 && !hasConflictingClubModifier(cleanRaw, best.cleanName)) {
    return best;
  }
  return null;
}

function pickFromCandidates(
  candidates: FootballLogoCatalogEntry[],
  normRaw: string,
  normUnsponsored: string,
  cleanRaw: string,
  wantsWomen: boolean,
  wantsYouth: boolean,
  allowFuzzy: boolean
): FootballLogoCatalogEntry | null {
  const eligible = candidates.filter(
    (it) => (!it.isWomen || wantsWomen) && (!it.isYouthOrReserve || wantsYouth)
  );
  if (!eligible.length) return null;

  const exact = eligible.find(
    (it) =>
      it.normName === normRaw ||
      it.normName === normUnsponsored ||
      it.normSlug === normRaw ||
      it.normSlug === normUnsponsored
  );
  if (exact) return exact;

  if (cleanRaw) {
    const cleanHits = eligible.filter((it) => it.cleanName === cleanRaw);
    if (cleanHits.length === 1) return cleanHits[0];
    if (cleanHits.length > 1) {
      let best = cleanHits[0];
      let bestDiff = Math.abs(best.normName.length - normRaw.length);
      for (let i = 1; i < cleanHits.length; i++) {
        const d = Math.abs(cleanHits[i].normName.length - normRaw.length);
        if (d < bestDiff) {
          best = cleanHits[i];
          bestDiff = d;
        }
      }
      return best;
    }
  }

  if (!allowFuzzy) return null;
  const queryTokens = cleanRaw.split(' ').filter((t) => t.length >= 2 && !GENERIC_TOKENS.has(t));
  return pickBestFuzzy(eligible, cleanRaw, queryTokens);
}

function resolveExplicitAlias(
  index: FootballLogoCatalogIndex,
  normRaw: string,
  normUnsponsored: string,
  cleanRaw: string,
  explicitCountry: string | null,
  competitionCountry: string | null,
  competitionRegion: Set<string> | null
): FootballLogoCatalogEntry | null {
  const keys = Array.from(new Set([normRaw, normUnsponsored, cleanRaw].filter(Boolean)));
  for (let i = 0; i < keys.length; i++) {
    const target = VERIFIED_ALIASES[keys[i]];
    if (!target) continue;
    const [country, slug] = target;
    if (explicitCountry && explicitCountry !== country) continue;
    if (competitionCountry && competitionCountry !== country) continue;
    if (competitionRegion && !competitionRegion.has(country)) continue;
    const hit = index.byCountryAndSlug.get(`${country}|${slug}`);
    if (hit) return hit;
  }

  const scopedCountry = explicitCountry || competitionCountry;
  if (scopedCountry) {
    for (let i = 0; i < keys.length; i++) {
      const scopedSlug = COUNTRY_SCOPED_ALIASES[`${scopedCountry}|${keys[i]}`];
      if (!scopedSlug) continue;
      const hit = index.byCountryAndSlug.get(`${scopedCountry}|${scopedSlug}`);
      if (hit) return hit;
    }
  }

  if (competitionRegion === ASIA_COUNTRIES && !explicitCountry) {
    const asiaMap: Record<string, [string, string]> = {
      'al ahli': ['saudi-arabia', 'al-ahli'],
      'al ahli saudi': ['saudi-arabia', 'al-ahli'],
      'al hilal': ['saudi-arabia', 'al-hilal'],
      'al ittihad': ['saudi-arabia', 'al-ittihad'],
      'al nassr': ['saudi-arabia', 'al-nassr'],
      'al faisaly': ['jordan', 'al-faisaly'],
      'al wahda': ['uae', 'al-wahda'],
    };
    const hitPair = asiaMap[cleanRaw];
    if (hitPair) {
      const hit = index.byCountryAndSlug.get(`${hitPair[0]}|${hitPair[1]}`);
      if (hit) return hit;
    }
  }

  if (competitionRegion === AFRICA_COUNTRIES && !explicitCountry) {
    const africaMap: Record<string, [string, string]> = {
      'al ahly': ['egypt', 'al-ahly'],
      est: ['tunisia', 'esperance'],
      rsb: ['morocco', 'rs-berkane'],
      usma: ['algeria', 'usm-alger'],
      opfc: ['south-africa', 'orlando-pirates'],
      apl: ['angola', 'petro-de-luanda'],
      yanga: ['tanzania', 'young-africans'],
    };
    const hitPair = africaMap[cleanRaw];
    if (hitPair) {
      const hit = index.byCountryAndSlug.get(`${hitPair[0]}|${hitPair[1]}`);
      if (hit) return hit;
    }
  }
  return null;
}

export function resolveFootballLogoEntry(
  index: FootballLogoCatalogIndex,
  rawTeamName: string,
  competitionHint = ''
): FootballLogoCatalogEntry | null {
  if (!rawTeamName || !rawTeamName.trim()) return null;
  const unescapedRaw = unescapeHtmlEntities(rawTeamName).trim();
  const explicitCountry = extractCountrySlugFromParens(unescapedRaw);
  const competitionCountry = inferCountryFromCompetition(competitionHint);
  const competitionRegion = inferRegionCountries(competitionHint);

  const withoutParens = unescapedRaw.replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
  const cleanedJammedSuffix = stripJammedLeagueSuffix(withoutParens);
  const normRaw = normalizeLogoTeamText(cleanedJammedSuffix);
  if (!normRaw) return null;
  const normUnsponsored = stripSponsorPrefix(normRaw);
  const cleanRaw = stripClubDescriptors(normUnsponsored);
  const rawTokens = normRaw.split(' ').filter(Boolean);
  const wantsWomen = rawTokens.some((t) => SQUAD_WOMEN_TOKENS.has(t));
  const wantsYouth = rawTokens.some((t) => STRICT_YOUTH_TOKENS.has(t));
  const targetCountry = explicitCountry || competitionCountry;

  // Guard: Al Hilal SC in CAF Champions League is Al-Hilal Omdurman (Sudan), NOT Saudi Al Hilal.
  if (
    competitionRegion === AFRICA_COUNTRIES &&
    !explicitCountry &&
    (cleanRaw === 'al hilal' || normRaw.startsWith('al hilal'))
  ) {
    return (
      index.byCountryAndSlug.get('sudan|al-hilal') ||
      index.byCountryAndSlug.get('sudan|al-hilal-omdurman') ||
      null
    );
  }

  // 1. Verified exact alias table
  const aliased = resolveExplicitAlias(
    index,
    normRaw,
    normUnsponsored,
    cleanRaw,
    explicitCountry,
    competitionCountry,
    competitionRegion
  );
  if (aliased) return aliased;

  // 2. Country-scoped match
  if (targetCountry) {
    const inCountry = index.byCountry.get(targetCountry) || [];
    const hit = pickFromCandidates(inCountry, normRaw, normUnsponsored, cleanRaw, wantsWomen, wantsYouth, true);
    if (hit) return hit;
    if (explicitCountry) return null;
  }

  // 3. Global exact normName / normSlug / cleanName match
  const exactPool: FootballLogoCatalogEntry[] = [];
  const seenKeys = new Set<string>();
  const addAll = (list?: FootballLogoCatalogEntry[]) => {
    if (!list) return;
    for (let i = 0; i < list.length; i++) {
      const it = list[i];
      const k = `${it.countrySlug}|${it.slug}`;
      if (!seenKeys.has(k)) {
        seenKeys.add(k);
        exactPool.push(it);
      }
    }
  };
  addAll(index.byNormName.get(normRaw));
  if (normUnsponsored !== normRaw) addAll(index.byNormName.get(normUnsponsored));
  addAll(index.byNormSlug.get(normRaw));
  if (normUnsponsored !== normRaw) addAll(index.byNormSlug.get(normUnsponsored));
  if (cleanRaw) addAll(index.byCleanName.get(cleanRaw));

  const eligibleExact = exactPool.filter(
    (it) => (!it.isWomen || wantsWomen) && (!it.isYouthOrReserve || wantsYouth)
  );
  if (eligibleExact.length > 0) {
    let strictExact = eligibleExact.filter(
      (it) =>
        it.normName === normRaw ||
        it.normName === normUnsponsored ||
        it.normSlug === normRaw ||
        it.normSlug === normUnsponsored
    );
    if (!strictExact.length) strictExact = eligibleExact;

    const regionFiltered = competitionRegion
      ? strictExact.filter((it) => competitionRegion.has(it.countrySlug))
      : strictExact;
    if (regionFiltered.length === 1) return regionFiltered[0];
    if (regionFiltered.length > 1) {
      if (competitionRegion === ASIA_COUNTRIES && cleanRaw === 'al ahli') {
        const hit = regionFiltered.find((it) => it.countrySlug === 'saudi-arabia');
        if (hit) return hit;
      }
      if (competitionRegion === AFRICA_COUNTRIES && cleanRaw === 'al ahly') {
        const hit = regionFiltered.find((it) => it.countrySlug === 'egypt');
        if (hit) return hit;
      }
      return regionFiltered[0];
    }
    if (!competitionRegion && strictExact.length === 1) return strictExact[0];
  }

  // 4. Token-bucket global fuzzy fallback (safe only for non-ambiguous names)
  const sigTokens = cleanRaw.split(' ').filter((t) => t.length >= 3 && !GENERIC_TOKENS.has(t));
  if (sigTokens.length > 0 && !explicitCountry) {
    const bucketPool: FootballLogoCatalogEntry[] = [];
    const bSeen = new Set<string>();
    for (let i = 0; i < Math.min(sigTokens.length, 3); i++) {
      const list = index.byToken.get(sigTokens[i]);
      if (!list) continue;
      for (let j = 0; j < list.length; j++) {
        const it = list[j];
        if ((it.isWomen && !wantsWomen) || (it.isYouthOrReserve && !wantsYouth)) continue;
        if (competitionRegion && !competitionRegion.has(it.countrySlug)) continue;
        const k = `${it.countrySlug}|${it.slug}`;
        if (!bSeen.has(k)) {
          bSeen.add(k);
          bucketPool.push(it);
        }
      }
    }
    if (bucketPool.length > 0 && bucketPool.length <= 250) {
      const fuzzy = pickBestFuzzy(bucketPool, cleanRaw, sigTokens);
      if (fuzzy) return fuzzy;
    }
  }

  return null;
}

export function resolveFootballLogoUrl(
  index: FootballLogoCatalogIndex | null,
  rawTeamName: string,
  competitionHint = ''
): string {
  if (!index) return '';
  const entry = resolveFootballLogoEntry(index, rawTeamName, competitionHint);
  return entry ? buildFootballLogoAssetUrl(entry, index.assetBase, FOOTBALL_LOGOS_DEFAULT_SIZE) : '';
}
