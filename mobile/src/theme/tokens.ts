/**
 * Design tokens — the single source of truth for colour, spacing, radius and size.
 *
 * What this is for
 *   Every visual constant in the app. Screens and components read colours from
 *   `useTheme()` and import the static scales from `@/theme`; the ESLint config
 *   forbids a raw hex value anywhere under src/features or src/components, so
 *   this file is the only place a colour is spelled out.
 *
 * Where the values come from
 *   Figma file kyUS7F8bg4x7GpcPEF4UDN ("Full Integrated Prototype Epic A, B, C"),
 *   variable collection `color/*`, as specified by handoff 01-design-tokens.md.
 *   The semantic names below match the Figma variable names so design and code
 *   refer to the same thing. Values that were hardcoded in Figma, derived, or
 *   changed for contrast are marked where they are declared; the full reasoning
 *   is in CONTRAST.md next to this file.
 *
 * How to change a colour
 *   Edit it here, then run `npm test`. tokens.test.ts recomputes every WCAG
 *   contrast pair from these values, in both themes, and fails if the change
 *   breaks one. Adjust the token until it passes — never the test.
 */

import { contrastRatio } from './contrast';

// --- Colour ----------------------------------------------------------------

/**
 * One theme's colours. Light and dark share these names exactly, so no
 * component ever references a theme directly — it asks `useTheme()` for
 * `colors.text` and gets whichever is live.
 */

export interface ColorTokens {
  /** Warm cream page background. */
  bg: string;
  /** Cards, rows, inputs. */
  surface: string;
  /** Bar-chart tracks, inset fills, muted chips. Never put `textMuted` on it. */
  surface2: string;
  /** Card borders and row dividers. Decorative: below 3:1 on purpose. */
  border: string;
  /**
   * Input outlines and secondary-button borders. Not in Figma: `border` is
   * 1.51:1 on white, and WCAG 1.4.11 needs a control's edge at 3:1.
   */
  borderControl: string;

  /** Primary text. */
  text: string;
  /**
   * Secondary text, inactive tab labels, and every qualifier that used to be
   * `textSubtle` — the `/mo` price suffix included. There is no third text
   * tier: 01 §1 bans Figma's `#78817b` for text (4.02:1), and a darkened
   * stand-in only invited the same misuse, so the token is gone.
   */
  textMuted: string;

  /** Primary buttons, active tab, links, prices. */
  accent: string;
  /** Text and icons drawn on an `accent` fill. Also the toggle thumb (02 §7). */
  onAccent: string;
  /** A pressed primary button: `accent` darkened 8% (02 §1). */
  accentPressed: string;
  /** Selected rows, the "Active" badge, avatar backgrounds. */
  accentSurface: string;

  /** Positive figures, confirmation totals. */
  success: string;
  /** Pale green "Monthly Total" card fill, and the toast fill. */
  successSurface: string;
  /** The toast's 1px outline (Figma node 3:955). Decorative. */
  successBorder: string;

  /** Destructive actions and validation errors ONLY. Never data. */
  danger: string;
  /** A pressed destructive button: `danger` darkened 8% (02 §1). */
  dangerPressed: string;
  /** Errored-field background. */
  dangerSurface: string;

  /**
   * The backdrop behind a bottom sheet: black at 70% — the value measured on
   * both sheets, confirm and destructive alike (02 §12). A colour string, not a
   * hex, like the `warning` fills below: translucency lives in tokens so
   * components never spell `rgba(` themselves.
   */
  scrim: string;

  /**
   * The warning family (01 §1), promoted from values hardcoded in Figma at the
   * Home price-change alert, node `4:2968`. `warning` is the icon itself; the
   * other three are the alert card's fill, its 1px border, and the 40px circle
   * behind the icon.
   *
   * They stay translucent at the alphas Figma draws, so one set of values
   * deepens correctly over `bg` and over a `surface` card. The dark theme keeps
   * those alphas over a lightened amber — see the note where it is declared.
   *
   * Text on `warningSurface` is `colors.text`, never `textMuted`: muted grey
   * measures 4.22:1 on the tint, a 12px AA failure (01 §1).
   */
  warning: string;
  warningSurface: string;
  warningBorder: string;
  warningIconBg: string;

  /** Bottom tab bar and sticky footers. */
  tabBar: string;
  /** Switch track when off. 3:1 on surface so "off" is visible, not just pale. */
  toggleOff: string;
}

export type ColorToken = keyof ColorTokens;

/** Light theme. The first ten are live Figma variables; see notes for the rest. */
export const lightColors: ColorTokens = {
  bg: '#f6f4ee',
  surface: '#ffffff',
  surface2: '#ece8de',
  border: '#d8d2c5',
  borderControl: '#8f897c',

  text: '#18272b',
  textMuted: '#626f6c',

  accent: '#105b5d',
  onAccent: '#ffffff',
  accentPressed: '#0f5456',
  accentSurface: '#dbe8e5',

  success: '#267465',
  // Hardcoded in Figma; promoted per 01 §1.
  successSurface: '#e7f0e9',
  successBorder: '#bed6c9',

  danger: '#b44735',
  dangerPressed: '#a64131',
  dangerSurface: '#f9ece8',

  scrim: 'rgba(0, 0, 0, 0.7)',

  // Measured at Home node 4:2968, with the alphas Figma draws.
  warning: '#996b13',
  warningSurface: 'rgba(153, 107, 19, 0.10)',
  warningBorder: 'rgba(153, 107, 19, 0.20)',
  warningIconBg: 'rgba(153, 107, 19, 0.13)',

  // The Figma tab bar is plain surface.
  tabBar: '#ffffff',
  toggleOff: '#76817d',
};

/**
 * Dark theme. Not drawn in Figma — derived to keep the same roles: a deep
 * teal-ink ground (the light theme's `text`, lifted), cream text, and a lighter
 * accent so it still reads at 4.5:1. Every pair is asserted in tokens.test.ts.
 */
export const darkColors: ColorTokens = {
  bg: '#121a1c',
  surface: '#1b2528',
  surface2: '#253033',
  border: '#34403f',
  borderControl: '#76827f',

  text: '#ece8de',
  textMuted: '#a7b0ad',

  accent: '#62b5ae',
  onAccent: '#0f1a1b',
  accentPressed: '#5aa7a0',
  accentSurface: '#1d3a3a',

  success: '#6bbfa6',
  successSurface: '#1b3530',
  successBorder: '#2f5446',

  danger: '#e58a77',
  dangerPressed: '#d37f6d',
  dangerSurface: '#3b2420',

  scrim: 'rgba(0, 0, 0, 0.7)',

  // Figma's #996b13 lightened, like accent/danger/success are: at the same
  // alphas over a dark ground the amber fills drift *towards* the ink, and the
  // icon on its own circle fell to 2.66:1. The alphas are Figma's; the hue is
  // this theme's. Every pair is asserted in tokens.test.ts.
  warning: '#d9ab4e',
  warningSurface: 'rgba(217, 171, 78, 0.10)',
  warningBorder: 'rgba(217, 171, 78, 0.20)',
  warningIconBg: 'rgba(217, 171, 78, 0.13)',

  tabBar: '#172123',
  toggleOff: '#76827f',
};

// --- Categories --------------------------------------------------------------

/**
 * The seven system categories (handoff 04 §Category).
 *
 * `CATEGORY_SLUGS` is what the API sends; `CategoryKey` is the camelCase token
 * key the server also returns as `color_token_key`. One taxonomy, used
 * everywhere — this replaced the specification's streaming/software/… enum.
 */
export const CATEGORY_SLUGS = [
  'entertainment',
  'productivity',
  'ai-tools',
  'cloud-storage',
  'news-media',
  'health-wellness',
  'other',
] as const;

export type Category = (typeof CATEGORY_SLUGS)[number];

export const CATEGORY_KEYS = [
  'entertainment',
  'productivity',
  'aiTools',
  'cloudStorage',
  'newsMedia',
  'healthWellness',
  'other',
] as const;

export type CategoryKey = (typeof CATEGORY_KEYS)[number];

export const categorySlugToKey: Record<Category, CategoryKey> = {
  entertainment: 'entertainment',
  productivity: 'productivity',
  'ai-tools': 'aiTools',
  'cloud-storage': 'cloudStorage',
  'news-media': 'newsMedia',
  'health-wellness': 'healthWellness',
  other: 'other',
};

/**
 * A subscription with no category (null). Distinct from the `other` category so
 * the two never render as the same word; it borrows `other`'s colour (US-8).
 */
export const UNCATEGORIZED_LABEL = 'Uncategorized';

/** Human-readable label for each category. */
export const CATEGORY_LABELS: Record<Category, string> = {
  entertainment: 'Entertainment',
  productivity: 'Productivity',
  'ai-tools': 'AI Tools',
  'cloud-storage': 'Cloud Storage',
  'news-media': 'News & Media',
  'health-wellness': 'Health & Wellness',
  other: 'Other',
};

export type CategoryColors = Record<CategoryKey, string>;

/**
 * One muted, low-chroma fill per category: chart bars, donut slices, legend
 * dots. Each is at least 3:1 on `surface`, `surface2` and `bg` (WCAG 1.4.11),
 * and colour never carries meaning alone — every use is paired with the label.
 *
 * Never use one for a destructive action, and never put an `entertainment`
 * dot next to a `danger` button: the hues are close (01 §2).
 */
export const lightCategoryColors: CategoryColors = {
  entertainment: '#be705e', // Figma
  productivity: '#9c7a2e', // Figma #b38b35, darkened: 2.58:1 on surface2
  aiTools: '#8a7798', // Figma donut legend, node 4:2957
  cloudStorage: '#507c92', // Figma donut legend, node 4:2952
  newsMedia: '#7c7a4a', // Derived — no fill in Figma
  healthWellness: '#547f78', // Figma #5d9088, darkened: 2.95:1 on surface2
  other: '#78746b', // Derived — neutral greige
};

export const darkCategoryColors: CategoryColors = {
  entertainment: '#d08a78',
  productivity: '#c9a55a',
  aiTools: '#a996b8',
  cloudStorage: '#7ba3b8',
  newsMedia: '#a8a571',
  healthWellness: '#7fb0a7',
  other: '#a39e93',
};

// --- Service tiles -------------------------------------------------------------

/** A service logo's circle fill and initial colour. */
export interface ServiceColors {
  tint: string;
  ink: string;
}

/**
 * Muted tint/ink pairs for a service with no catalog brand colour (01 §3).
 * Every `ink` meets 4.5:1 on its own `tint`.
 */
export const lightServicePalette: readonly ServiceColors[] = [
  { tint: '#f4e3dd', ink: '#8a3f2c' },
  { tint: '#f3ead3', ink: '#6b521b' },
  { tint: '#dfece9', ink: '#355f58' },
  { tint: '#e9e3ef', ink: '#5a4868' },
  { tint: '#dde7ee', ink: '#2f5468' },
  { tint: '#ebeadb', ink: '#55532f' },
  { tint: '#e9e7e2', ink: '#4f4b43' },
];

export const darkServicePalette: readonly ServiceColors[] = [
  { tint: '#3a2620', ink: '#e7a493' },
  { tint: '#3a3120', ink: '#dcc07f' },
  { tint: '#203532', ink: '#95c7bd' },
  { tint: '#2f2838', ink: '#c4b2d3' },
  { tint: '#1f2e38', ink: '#9cc0d3' },
  { tint: '#30301f', ink: '#c7c48e' },
  { tint: '#2c2a26', ink: '#c9c4b9' },
];

/**
 * Picks a service's colours from its name. Deterministic — never random — so
 * the same name is the same colour on every device and every launch.
 *
 * Case and surrounding whitespace are ignored, so "Netflix" and " netflix "
 * match.
 */
export function serviceTint(
  name: string,
  palette: readonly ServiceColors[] = lightServicePalette,
): ServiceColors {
  const key = name.trim().toLowerCase();
  // FNV-1a: tiny, stable across JS engines, and spreads short strings well.
  let hash = 0x811c9dc5;
  for (let i = 0; i < key.length; i += 1) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  // The palette is a non-empty constant, so the index is always in range.
  return palette[hash % palette.length] as ServiceColors;
}

/** Mixes `a` into `b` by `t` (0 = all `b`, 1 = all `a`). Both `#rrggbb`. */
function mixHex(a: string, b: string, t: number): string {
  const channel = (hex: string, at: number) => parseInt(hex.slice(at, at + 2), 16);
  return `#${[1, 3, 5]
    .map((at) => Math.round(channel(a, at) * t + channel(b, at) * (1 - t)))
    .map((c) => c.toString(16).padStart(2, '0'))
    .join('')}`;
}

/** How much of the brand colour a dark-theme tile keeps: Figma's 13% tile alpha, rounded up. */
const DARK_BRAND_TINT = 0.2;

/**
 * A catalog service's brand pair, for the live scheme (11 §3.5).
 *
 * The catalog's pairs are drawn for the cream theme: a pale tint (Netflix
 * `#ffecee`) with the brand colour as ink. On a dark surface that tint is a
 * bright disc, the brightest thing in a list row. In dark, the tile becomes the
 * brand colour at a low mix over `surface`, and the ink is the brand colour
 * lifted towards `text` until it reads at 3:1 on that tile, the bar 01 §3 sets
 * for the user-entered palette's graphics. A pair that is already dark (the
 * Family screen passes the dark service palette) is left alone.
 */
export function brandColorsFor(
  brand: ServiceColors,
  scheme: 'light' | 'dark',
): ServiceColors {
  const hex = /^#[0-9a-f]{6}$/i;
  if (scheme === 'light' || !hex.test(brand.tint) || !hex.test(brand.ink)) return brand;
  if (contrastRatio(brand.tint, darkColors.surface) < 2) return brand;

  const tint = mixHex(brand.ink, darkColors.surface, DARK_BRAND_TINT);
  let ink = brand.ink;
  for (let lift = 0.1; contrastRatio(ink, tint) < 3 && lift <= 1; lift += 0.1) {
    ink = mixHex(darkColors.text, brand.ink, lift);
  }
  return { tint, ink };
}

// --- Spacing, radius, sizing -----------------------------------------------

/** 4pt base scale, as observed in the Figma file. */
export const spacing = {
  /** Icon-to-label gap in the tab bar. */
  xs: 4,
  /** Label-to-input gap, intra-group gap. */
  sm: 8,
  /** Logo-to-text gap in list rows. */
  md: 12,
  /** Row horizontal padding, screen gutter. */
  lg: 16,
  /** Summary-card inner padding. */
  xl: 20,
  /** Card padding, screen gutter on the 402-wide baseline. */
  xxl: 24,
} as const;

/**
 * Corner radii.
 *
 * `button` is 6, not the 5 Figma draws: cards are 6 and buttons 5, a 1px
 * difference that was almost certainly unintentional. Normalized to 6 per 01 §5
 * and flagged to the designer in CONTRAST.md.
 */
export const radius = {
  /** Cards, inputs, list rows, bar tracks. */
  card: 6,
  /** Buttons. */
  button: 6,
  /**
   * Status badges, count badges and filter chips. Measured at 4 in Figma, and
   * 01 §5 says measured wins over the pill this file first assumed.
   */
  badge: 4,
  /**
   * Anything that must read as fully round: bar tracks and progress fills, the
   * toggle track and thumb, the sheet grabber, the 8px category dot.
   */
  pill: 999,
  /** 40px service logo circles. */
  avatar: 20,
  /** 48px centre add button. */
  fab: 24,
  /** Top corners of a bottom sheet — measured at 24 on both sheets (02 §12). */
  sheet: 24,
} as const;

/** The floor for anything tappable. Graded, and enforced by component tests. */
export const touchTarget = {
  min: 44,
} as const;

/** The design baseline frame: iPhone 16 Pro. */
export const device = {
  baseline: 402,
} as const;

/**
 * Fixed component sizes, measured in Figma by handoff 02 and 03. The section
 * of the handoff each value comes from is noted beside it.
 */
export const sizes = {
  /** Minimum touch target — an alias of `touchTarget.min`. */
  minTouch: touchTarget.min,
  /** Button height (02 §1). */
  button: 48,
  /** Text input, Select and DateField height (02 §2). */
  field: 52,
  /** Segmented control: one segment, and the padded track around it (02 §4). */
  segment: 40,
  segmentTrack: 44,
  /** Chips. */
  chip: 44,
  /** Subscription list row — Figma sub-card, node 3:1686 (02 §9). */
  rowSubscription: 72,
  /** Settings rows — Figma node 3:1819 (02 §11). */
  rowSettings: 46,
  rowSettingsToggle: 52,
  /** Settings-row stepper buttons (02 §11) — 28 visible, 44 to the finger. */
  stepper: 28,
  /** Standalone Stepper control, beside a Select of the same height (02 §16). */
  stepperControl: 44,
  /** The − and + glyphs inside a standalone Stepper (02 §16). */
  iconStepper: 14,
  /** Search field (02 §18) — 44, not the 52 of a form field. */
  search: 44,
  /** FilterChip: 28 drawn, 44 to the finger via hitSlop (02 §17). */
  chipVisual: 28,
  /** Toggle track and thumb (02 §7). */
  toggleWidth: 40,
  toggleHeight: 24,
  toggleThumb: 20,
  toggleInset: 2,
  /** Hairline divider. Pixel-snapping is left to React Native. */
  hairline: 1,
  /** Focused or errored field border (02 §2). */
  borderFocus: 2,
  /** The circle behind a warning banner's icon — 01 §1 `warningIconBg`. */
  warningIcon: 40,
  /**
   * ServiceMark diameters (02 §21). The four the design draws, plus the 28
   * square used by the dense member-subscription rows on Member detail.
   */
  markSquare: 28,
  markCompact: 36,
  mark: 40,
  markMedium: 44,
  markLarge: 72,
  /** Height of a stacked bar and of a single category bar (Figma bar track: 12). */
  barStacked: 12,
  barRow: 12,
  /** Gap between stacked-bar segments. */
  barGap: 2,
  /** Category dot (02 §10). */
  dot: 8,
  /**
   * The leading currency-symbol column in SelectCurrency (09 §2), wide enough
   * for "CHF" so every row's name starts on the same vertical line.
   */
  currencySymbol: 32,
  /** Icon sizes: tab and FAB icons, field chevrons, the select check, toasts. */
  icon: 20,
  iconSmall: 16,
  iconCheck: 18,
  /** EmptyState illustration icon (02 §14). */
  iconLarge: 48,
  /** Bottom tab bar, one tab, and the centre FAB (03 §2). */
  tabBar: 72,
  tabWidth: 72,
  fab: 48,
  fabFrame: 56,
  /** Screen header and its 32px back/action buttons (03 §4). */
  header: 56,
  headerButton: 32,
  /** Bottom-sheet grabber (02 §12). */
  grabberWidth: 40,
  grabberHeight: 4,
  /**
   * The destructive sheet's header (02 §12, measured on the Delete sheet
   * `4:4330`): a 48px `dangerSurface` circle holding a 24px alert triangle, and
   * a 34pt bottom padding that the safe-area inset is added to.
   */
  sheetIconCircle: 48,
  iconAlert: 24,
  sheetBottomDestructive: 34,
  /** Toast minimum height (02 §13). */
  toast: 44,
  /** Readable measure for centred prose (EmptyState). */
  proseWidth: 280,

  // --- Screen-specific sizes from handoffs 05-07 ---------------------------
  // Each of these was previously snapped to the nearest token above by the
  // screen that needed it, because rule 6 forbids a literal and no token
  // existed. The comment on each names the handoff it is measured from.

  /** Auth brand bar — 05 §10. Taller than `header`, which it is not. */
  authBar: 64,
  /** Auth brand mark — 05 §10. */
  markBrand: 30,
  /**
   * The auth confirmation screens' icon (05 §4): a 34px glyph in a 72px
   * circle. The circle matches `markLarge` numerically but is not a service
   * mark, so it gets its own name.
   */
  statusCircle: 72,
  iconStatus: 34,
  /**
   * Home's category donut (06 §2.3): a 90px ring drawn with a 14px stroke,
   * inside a 100px box.
   */
  donutBox: 100,
  donutRing: 90,
  donutStroke: 14,
  /**
   * The "Subscription added" icon (07 §3, node `4:3587`): a 32px check in an
   * 80px `success` @ 10% circle. Same circle-and-glyph pair as
   * `sheetIconCircle`/`iconAlert`.
   */
  successCircle: 80,
  iconSuccess: 32,
  /** Top padding of the success state (07 §3) — sides and bottom are tokens. */
  successTop: 80,
} as const;

/** Opacities. */
export const opacity = {
  /** A pressable that has no fill change of its own while the finger is down. */
  pressed: 0.7,
  /** Legacy dim for disabled controls that have no designed disabled state. */
  disabled: 0.45,
  /** A cancelled subscription's title and price (02 §9). */
  cancelled: 0.6,
  /** Skeleton pulse range, and its static value under reduced motion (02 §14). */
  pulseLow: 0.4,
  pulseHigh: 1,
  skeletonStatic: 0.6,
} as const;

/**
 * Motion durations in milliseconds (02 §15). Every animation reads its timing
 * from here through `useMotion()`, which also applies the reduced-motion rule.
 */
export const motion = {
  /** Button scale and ListRow fill on press. */
  press: 100,
  /** Button pressed scale. */
  pressScale: 0.98,
  /** Bottom sheet in and out. */
  sheetIn: 300,
  sheetOut: 250,
  /** Toast enter, and how far it rises. */
  toast: 200,
  toastRise: 8,
  /** How long a toast stays up. */
  toastHold: 3000,
  /** Modal screen presentation. */
  modal: 350,
  /** Skeleton pulse, one full cycle. */
  pulse: 1500,
  /** Toggle thumb travel. */
  toggle: 150,
  /** The cross-fade that replaces movement under reduced motion. */
  crossFade: 150,
  /** The auth confirmation icon's scale-in (05 §10). */
  statusIcon: 400,
  /** Home's category donut sweeping from 0 on first render (06 §7). */
  donutSweep: 600,
  /** Form to success-state cross-fade on Add subscription (07 §12). */
  successFade: 250,
} as const;

export const tokens = {
  lightColors,
  darkColors,
  lightCategoryColors,
  darkCategoryColors,
  spacing,
  radius,
  touchTarget,
  device,
  sizes,
  opacity,
  motion,
} as const;

export type Tokens = typeof tokens;
