export type TimeRange = "short_term" | "medium_term" | "long_term";

export type VisualPresetId =
  | "thermal-infrared"
  | "holographic-chrome"
  | "acid-neon-grain"
  | "midnight-aurora"
  | "retro-analog-vinyl";

export type NarratorPersonaId =
  | "dry-wit"
  | "cinematic-hype"
  | "late-night-poetic"
  | "best-friend-chaos"
  | "scifi-analyst";

export type FoilPatternId =
  | "prismatic-diag"
  | "thermal-iridescent"
  | "chrome-wave"
  | "aurora-foil"
  | "amber-hologram";

export type ListeningPlaceSceneId =
  | "scooter-midnight"
  | "rooftop-sunset"
  | "neon-night-train"
  | "underground-studio"
  | "coastal-highway"
  | "rainy-loft";

export type Object3DSetId = "dice-vinyl" | "heart-star" | "lock-bolt";

export type MiniGameVariantId = "guess-track-1" | "older-track" | "true-or-false";

export type SlideTypeId =
  | "sonic-ripple-intro"
  | "global-pulse-ticker"
  | "origin-point"
  | "escalating-tally"
  | "age-teaser"
  | "age-guess-game"
  | "age-reveal"
  | "genres-teaser"
  | "top-genres-interactive"
  | "sound-status-teaser"
  | "sound-status-reveal"
  | "tracks-teaser"
  | "tracks-mosaic-countdown"
  | "tracks-minigame"
  | "track-1-reveal"
  | "top-5-tracks"
  | "top-playlists"
  | "album-crate-dig"
  | "top-5-albums"
  | "airplane-window-teaser"
  | "listening-place-360"
  | "artists-pack-teaser"
  | "trading-card-pack"
  | "top-5-artists-bubbles"
  | "sonic-twin"
  | "warp-finale-poster";

export interface TrackData {
  rank: number;
  id: string;
  uri: string;
  title: string;
  artist: string;
  primaryArtist: string;
  artistsMeta: Array<{ id: string; name: string }>;
  album: string;
  albumId: string;
  releaseDate: string;
  releaseYear: number | null;
  durationMs: number;
  explicit: boolean;
  popularity: number;
  previewUrl: string;
  cover: string;
  localPlays: number;
  localMinutes: number;
  wittyTag: string;
}

export interface ArtistData {
  rank: number;
  id: string;
  name: string;
  avatar: string;
  genres: string[];
  primaryGenre: string;
  popularity: number;
  followers: number;
  topTracksCount: number;
  listeningPower: number; // 0..1000 transparent derived score
  topTrack: TrackData | null;
  localPlays: number;
  localMinutes: number;
}

export interface GenreTrackGroup {
  rank: number;
  name: string;
  pct: number;
  count: number;
  accentColor: string;
  representativeTrack: TrackData | null;
}

export interface PlaylistData {
  id: string;
  name: string;
  owner: string;
  totalTracks: number;
  cover: string;
  uri: string;
}

export interface AlbumCrateData {
  rank: number;
  albumId: string;
  name: string;
  artist: string;
  cover: string;
  releaseYear: number | null;
  trackCount: number;
  avgPopularity: number;
  tracks: TrackData[];
  crateTag: string;
}

export interface ListeningAgeData {
  age: number;
  weightedYear: number;
  decadeLabel: string;
  compareAge: number;
  compareYear: number;
  compareDecadeLabel: string;
  evolution: "younger" | "same" | "older";
  deltaYears: number;
  validCount: number;
}

export interface SoundStatusProfile {
  id: string;
  title: string;
  shortTag: string;
  emblem: "heart" | "dice" | "lock" | "bolt" | "star" | "vinyl" | "infinity" | "prism";
  explanation: string;
  metricsLine: string;
}

export interface ListeningPlaceData {
  sceneId: ListeningPlaceSceneId;
  headline: string;
  locationLabel: string;
  timestampLabel: string;
  atmosphereNote: string;
  peakHour: number;
  floatingTracks: TrackData[];
}

export interface SonicTwinData {
  poleA: { label: string; sub: string; color: string; image: string };
  poleB: { label: string; sub: string; color: string; image: string };
  bridgeStory: string;
  deepCutTrack: TrackData | null;
}

export interface EscalatingTallyData {
  totalValue: number;
  unitLabel: string;
  isRealLoggedMinutes: boolean;
  steps: [number, number, number];
  subtitle: string;
}

export interface MiniGameBundle {
  "guess-track-1": { available: boolean; options: TrackData[]; correctId: string };
  "older-track": { available: boolean; trackA: TrackData | null; trackB: TrackData | null };
  "true-or-false": {
    available: boolean;
    statements: Array<{ statement: string; answer: boolean; proof: string }>;
  };
}

export interface WrappedData {
  timeRange: TimeRange;
  periodLabel: string;
  periodShort: string;
  connected: boolean;
  user: {
    id: string;
    displayName: string;
    avatar: string;
  };
  originTrack: TrackData | null;
  originCollageCovers: string[];
  originContextLabel: string;
  escalatingTally: EscalatingTallyData;
  listeningAge: ListeningAgeData;
  topGenres: GenreTrackGroup[];
  totalGenresCount: number;
  soundStatus: SoundStatusProfile;
  topTracks: TrackData[];
  topPlaylists: PlaylistData[];
  topAlbums: AlbumCrateData[];
  listeningPlace: ListeningPlaceData;
  topArtists: ArtistData[];
  sonicTwin: SonicTwinData;
  miniGames: MiniGameBundle;
  coverUrls: string[];
  totalTracksCount: number;
  totalArtistsCount: number;
  avgPopularity: number;
  explicitPct: number;
  hasData: boolean;
}

export interface VisualPreset {
  id: VisualPresetId;
  name: string;
  shortBadge: string;
  tagline: string;
  fonts: {
    display: string;
    body: string;
    mono: string;
  };
  colors: {
    bg: string;
    bgDeep: string;
    surface: string;
    border: string;
    text: string;
    muted: string;
    accent: string;
    accent2: string;
    accent3: string;
    accent4: string;
    inkOnAccent: string;
  };
  grainOpacity: number;
  foilPattern: FoilPatternId;
  waveMode: "thermal" | "chrome" | "acid" | "aurora" | "vinyl";
  audioTimbre: "thermal-warm" | "chrome-glass" | "acid-punch" | "aurora-silk" | "vinyl-analog";
}

export interface NarratorPersona {
  id: NarratorPersonaId;
  name: string;
  badge: string;
  pick: (slot: string, data: WrappedData, rng: () => number, extra?: Record<string, string | number>) => string;
  tallyReactions: [string, string, string];
}

export interface SlideSpec {
  id: string;
  index: number;
  type: SlideTypeId;
  chapterNum: number;
  chapterTitle: string;
  title: string;
  durationMs: number;
  interactive: boolean;
  top20Kind: null | "tracks" | "albums" | "artists";
  bgMode: "waves" | "ripples" | "globe" | "mosaic" | "warp" | "clean";
  soundtrackSlot: "intro" | "era" | "genre" | "track3" | "track2" | "track1" | "crate" | "place" | "artist1" | "finale";
  seedSlice: number;
  variant: number;
}

export interface WrappedRunConfig {
  runSeed: number;
  editionNumber: number;
  editionBadge: string;
  timeRange: TimeRange;
  preset: VisualPreset;
  narrator: NarratorPersona;
  object3DSet: Object3DSetId;
  foilPattern: FoilPatternId;
  miniGameVariant: MiniGameVariantId;
  sceneTintHue: number;
  listStyleVariant: number; // 0 | 1 | 2
  slides: SlideSpec[];
  estimatedDurationSec: number;
  generatedAt: number;
}
