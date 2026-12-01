// Color language for the file tree: every file and every folder gets a color —
// nothing is plain white. Common types follow the conventions VS Code's icon
// themes established (JavaScript yellow, TypeScript blue, Git orange); anything
// unmapped falls back to a deterministic hash over the palette, so unknown
// files still look deliberate and keep their color across renders. Each tone
// ships a light/dark pair so icons read on both themes.

// Full class literals: Tailwind only generates utilities it can read in source,
// so these must never be built with string interpolation.
const TONES = {
  yellow: "text-yellow-600 dark:text-yellow-400",
  blue: "text-blue-600 dark:text-blue-400",
  amber: "text-amber-600 dark:text-amber-400",
  sky: "text-sky-600 dark:text-sky-400",
  orange: "text-orange-600 dark:text-orange-400",
  cyan: "text-cyan-600 dark:text-cyan-400",
  fuchsia: "text-fuchsia-600 dark:text-fuchsia-400",
  green: "text-green-600 dark:text-green-400",
  stone: "text-stone-500 dark:text-stone-400",
  teal: "text-teal-600 dark:text-teal-400",
  red: "text-red-600 dark:text-red-400",
  rose: "text-rose-600 dark:text-rose-400",
  violet: "text-violet-600 dark:text-violet-400",
  indigo: "text-indigo-600 dark:text-indigo-400",
  purple: "text-purple-600 dark:text-purple-400",
  lime: "text-lime-600 dark:text-lime-400",
  emerald: "text-emerald-600 dark:text-emerald-400",
  slate: "text-slate-500 dark:text-slate-400",
  pink: "text-pink-600 dark:text-pink-400",
  subtle: "text-subtle",
} as const;

type ToneName = keyof typeof TONES;

/**
 * The hash fallback's palette: every chromatic tone except the grays. Stone,
 * slate and subtle read as white-ish, so the fallback never deals them — an
 * unmapped file still gets a real color.
 */
const HASH_TONES: readonly ToneName[] = [
  "yellow",
  "blue",
  "amber",
  "sky",
  "orange",
  "cyan",
  "fuchsia",
  "green",
  "teal",
  "red",
  "rose",
  "violet",
  "indigo",
  "purple",
  "lime",
  "emerald",
  "pink",
];

/** FNV-1a over the name: stable across renders, scattered across the palette. */
function hashTone(name: string): string {
  let hash = 2166136261;
  for (let i = 0; i < name.length; i += 1) {
    hash ^= name.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return TONES[HASH_TONES[Math.abs(hash) % HASH_TONES.length]!];
}

const EXT_TONES: Record<string, ToneName> = {
  js: "yellow",
  jsx: "yellow",
  mjs: "yellow",
  cjs: "yellow",
  ts: "blue",
  tsx: "blue",
  mts: "blue",
  cts: "blue",
  json: "amber",
  jsonc: "amber",
  json5: "amber",
  md: "sky",
  markdown: "sky",
  rst: "sky",
  adoc: "sky",
  txt: "teal",
  text: "teal",
  nfo: "teal",
  log: "amber",
  html: "orange",
  htm: "orange",
  xhtml: "orange",
  css: "cyan",
  scss: "fuchsia",
  sass: "fuchsia",
  less: "fuchsia",
  styl: "fuchsia",
  py: "green",
  pyi: "green",
  rs: "stone",
  go: "teal",
  mod: "teal",
  sum: "teal",
  java: "red",
  gradle: "red",
  rb: "rose",
  erb: "rose",
  php: "violet",
  c: "indigo",
  h: "indigo",
  cpp: "purple",
  hpp: "purple",
  cc: "purple",
  cxx: "purple",
  hh: "purple",
  cs: "lime",
  csx: "lime",
  sh: "emerald",
  bash: "emerald",
  zsh: "emerald",
  fish: "emerald",
  ps1: "blue",
  psm1: "blue",
  psd1: "blue",
  bat: "green",
  cmd: "green",
  swift: "orange",
  kt: "violet",
  kts: "violet",
  dart: "cyan",
  lua: "blue",
  r: "sky",
  pl: "blue",
  pm: "blue",
  scala: "red",
  sbt: "red",
  vue: "green",
  svelte: "orange",
  astro: "purple",
  sql: "cyan",
  yml: "red",
  yaml: "red",
  toml: "orange",
  xml: "lime",
  xsd: "lime",
  xsl: "lime",
  csv: "green",
  tsv: "green",
  ini: "yellow",
  cfg: "yellow",
  conf: "yellow",
  env: "yellow",
  lock: "pink",
  graphql: "pink",
  gql: "pink",
  proto: "cyan",
  prisma: "cyan",
  png: "pink",
  jpg: "pink",
  jpeg: "pink",
  gif: "pink",
  webp: "pink",
  avif: "pink",
  svg: "pink",
  ico: "pink",
  bmp: "pink",
  mp4: "rose",
  webm: "rose",
  mov: "rose",
  m4v: "rose",
  ogv: "rose",
  mp3: "violet",
  wav: "violet",
  ogg: "violet",
  m4a: "violet",
  flac: "violet",
  pdf: "red",
  doc: "blue",
  docx: "blue",
  odt: "blue",
  rtf: "blue",
  xls: "green",
  xlsx: "green",
  ods: "green",
  ppt: "orange",
  pptx: "orange",
  odp: "orange",
  ttf: "indigo",
  otf: "indigo",
  woff: "indigo",
  woff2: "indigo",
  zip: "yellow",
  tar: "yellow",
  gz: "yellow",
  bz2: "yellow",
  xz: "yellow",
  rar: "yellow",
  "7z": "yellow",
  exe: "red",
  msi: "red",
  dll: "orange",
  so: "orange",
  dylib: "orange",
};

/** Exact file names that beat their extension (or their lack of one). Lowercase. */
const FILE_NAME_TONES: Record<string, ToneName> = {
  dockerfile: "blue",
  "docker-compose.yml": "blue",
  "docker-compose.yaml": "blue",
  ".dockerignore": "blue",
  makefile: "red",
  gnumakefile: "red",
  cmakelists: "red",
  ".gitignore": "orange",
  ".gitattributes": "orange",
  ".gitmodules": "orange",
  codeowners: "orange",
  ".editorconfig": "slate",
};

/**
 * Basenames that beat their extension, whatever rides after them: LICENSE,
 * LICENSE-MIT and LICENSE.md all read as the license. The dash strip runs
 * after the exact match, so docker-compose.yml keeps its own tone.
 */
const FILE_BASE_TONES: Record<string, ToneName> = {
  license: "lime",
  licence: "lime",
  copying: "lime",
  copyright: "lime",
  notice: "lime",
  authors: "lime",
  contributors: "lime",
  patents: "lime",
  readme: "sky",
  changelog: "sky",
  contributing: "sky",
};

/** Folder purposes by exact lowercase name. Everything else hashes to a color. */
const FOLDER_TONES: Record<string, ToneName> = {
  ".git": "orange",
  api: "sky",
  apis: "sky",
  rest: "sky",
  graphql: "sky",
  trpc: "sky",
  server: "violet",
  servers: "violet",
  backend: "violet",
  backends: "violet",
  script: "emerald",
  scripts: "emerald",
  config: "slate",
  configs: "slate",
  ".config": "slate",
  conf: "slate",
  settings: "slate",
  ci: "slate",
  workflows: "slate",
  docs: "blue",
  doc: "blue",
  documentation: "blue",
  wiki: "blue",
  test: "green",
  tests: "green",
  testing: "green",
  __tests__: "green",
  spec: "green",
  specs: "green",
  e2e: "green",
  public: "pink",
  static: "pink",
  assets: "pink",
  images: "pink",
  img: "pink",
  media: "pink",
  resources: "pink",
  components: "cyan",
  ui: "cyan",
  views: "cyan",
  pages: "cyan",
  screens: "cyan",
  types: "teal",
  interfaces: "teal",
  models: "teal",
  model: "teal",
  schemas: "teal",
  schema: "teal",
  utils: "indigo",
  helpers: "indigo",
  common: "indigo",
  shared: "indigo",
  core: "indigo",
  lib: "indigo",
  hooks: "fuchsia",
  middleware: "fuchsia",
  plugins: "fuchsia",
  extensions: "fuchsia",
  build: "stone",
  dist: "stone",
  out: "stone",
  target: "stone",
  bin: "stone",
  obj: "stone",
  tmp: "stone",
  temp: "stone",
  cache: "stone",
  logs: "stone",
  log: "stone",
};

/**
 * The tone class for a file's icon: exact name first, then known basename,
 * then extension, then a hash of the name. `isCode` stays so callers read
 * unchanged; the fallback colors code and data alike, so nothing is white.
 */
export function fileIconTone(name: string, _isCode: boolean): string {
  const lower = name.toLowerCase();
  const exact = FILE_NAME_TONES[lower];
  if (exact) {
    return TONES[exact];
  }
  const dot = lower.lastIndexOf(".");
  const ext = dot > 0 ? lower.slice(dot + 1) : "";
  if (!ext) {
    // LICENSE-MIT, changelog-2024: a dash suffix on an extensionless name still reads as the base.
    const based = FILE_BASE_TONES[lower.split("-")[0]!];
    if (based) {
      return TONES[based];
    }
  } else {
    const base = lower.slice(0, dot).split(".")[0]!;
    const based = FILE_BASE_TONES[base] ?? FILE_BASE_TONES[base.split("-")[0]!];
    if (based) {
      return TONES[based];
    }
    const tone = EXT_TONES[ext];
    if (tone) {
      return TONES[tone];
    }
  }
  return hashTone(lower);
}

/**
 * The tone class for a folder's icon: purpose colors by name, otherwise a hash
 * of the name, so neighboring folders differ instead of sharing one gold.
 */
export function folderTone(name: string): string {
  const lower = name.toLowerCase();
  const exact = FOLDER_TONES[lower];
  if (exact) {
    return TONES[exact];
  }
  return hashTone(lower);
}

/**
 * A stable colour for anything that is not a file or a folder: a thread title, a model, a skill,
 * a task mode. Neighbouring entries land on different tones instead of sharing one, and the same
 * name keeps its colour across restarts and reloads.
 */
export function seedTone(seed: string): string {
  return hashTone(seed.toLowerCase());
}
