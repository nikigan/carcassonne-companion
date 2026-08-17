import {
  createContext,
  createElement,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react'
import type { ColorKey } from './colors'
import type { ExpansionId } from './expansions'
import type { PieceId } from './meepleSet'
import {
  ANIMAL_EMOJI,
  BARN_EMOJI,
  CATHEDRAL_EMOJI,
  FEATURE_EMOJI,
  GOODS_EMOJI,
  INN_EMOJI,
  MAGE_EMOJI,
  PIG_EMOJI,
  TOKEN_EMOJI,
  WITCH_EMOJI,
  type FeatureType,
} from './scoring'
import type {
  CircusAnimal,
  GoodType,
  MagicFigure,
  ScoreDescriptor,
  TokenType,
} from './types'

import type { Lang } from './lang'
export type { Lang }

export const LANGUAGES: { code: Lang; label: string }[] = [
  { code: 'en', label: 'EN' },
  { code: 'ru', label: 'RU' },
]

const STORAGE_KEY = 'carcassonne-companion:lang'

/* ------------------------------------------------------------------ *
 * Pluralization helpers
 * ------------------------------------------------------------------ */

function pluralEn(n: number, one: string, many: string): string {
  return n === 1 ? one : many
}

/**
 * Russian has three plural forms (one / few / many), selected by the last
 * digit(s) of the number. `forms` is [one, few, many].
 */
function pluralRu(n: number, forms: [string, string, string]): string {
  const mod10 = n % 10
  const mod100 = n % 100
  if (mod10 === 1 && mod100 !== 11) return forms[0]
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return forms[1]
  return forms[2]
}

/* ------------------------------------------------------------------ *
 * String tables
 * ------------------------------------------------------------------ */

export interface Strings {
  appTitle: string
  appSubtitle: string
  menu: string
  editPlayers: string
  resetScores: string
  newGame: string
  endgamePhase: string
  endgameBadge: string
  confirmReset: string
  confirmNewGame: string

  playersHeading: string
  playersHint: string
  colorLabel: string
  noPlayers: string
  playerNamePlaceholder: string
  add: string
  startGame: string
  defaultPlayerName: (n: number) => string
  removePlayerAria: (name: string) => string
  playerNameAria: string

  featuresTab: string
  goodsTab: string
  manualTab: string
  featureNames: Record<FeatureType, string>
  tiles: string
  pennants: string
  tilesAndPennants: string
  completed: string
  surroundingTiles: string
  completedCities: string
  roadHint: string
  cityHint: string
  cloisterHint: string
  gardenHint: string
  abbeyHint: string
  fieldHint: string
  barnHint: string
  barnCutHint: string
  currentScore: (score: number) => string
  addPoints: (n: number) => string
  points: string
  close: string
  decreaseAria: (label: string) => string
  increaseAria: (label: string) => string

  // Expansions
  inn: string
  cathedral: string
  pig: string
  barn: string
  fieldModeLabel: string
  barnCutShort: string
  castleValue: string
  castleHint: string
  useRecentScore: string
  goldIngots: string
  goldHint: string
  messageHint: string
  goodNames: Record<GoodType, string>
  recordGoods: string
  goodsTabHint: string
  scoreTradeGoods: string
  scoreGold: string
  goodsMajority: (good: string) => string
  goodsLabel: string

  // Mage & Witch
  magicLabel: string
  magicNone: string
  mage: string
  witch: string

  // Circus & Artists
  meeples: string
  acrobatsCount: string
  ringmasterTiles: string
  circusHint: string
  acrobatsHint: string
  ringmasterHint: string
  animalNames: Record<CircusAnimal, string>

  // The Princess & the Dragon
  fairyTurnBonus: string
  fairyFeatureBonus: string
  fairyHint: string

  // The Tower
  ransomHint: string
  /** The scoring sheet picks the PAYER: it is opened on the player collecting
   *  the ransom, as every other form on that sheet is opened on the player
   *  being given points. */
  ransomPaidByLabel: string
  /** The voice card picks the CAPTOR: a spoken ransom names the payer as its
   *  subject, so the row is already about them. */
  ransomPaidToLabel: string
  /** Shown instead of the submit when the payer cannot afford a buy-back. */
  ransomNeedsPoints: (cost: number) => string
  takeRansom: (cost: number, name: string) => string
  /** A ransom's one-line summary on the voice confirmation card. */
  ransomTo: (name: string) => string
  /** Sheet: no payer picked yet. */
  ransomNoPayer: string
  /** Voice card: a ransom row with nobody to pay yet. */
  ransomNoCaptor: string

  // Expansion configuration
  expansionsTitle: string
  expansionsHint: string
  expansionNames: Record<ExpansionId, string>
  expansionDescriptions: Record<ExpansionId, string>

  // The meeple set: which physical pieces the chosen expansions call for.
  // Piece names take the count because Russian declines the noun with it.
  meepleSetMenu: string
  meepleSetTitle: string
  meepleSetHint: (players: number) => string
  meepleSetPerPlayer: string
  meepleSetOnTable: string
  meepleSetInBox: string
  meepleSetInBoxHint: string
  meepleSetNeutral: string
  pieceNames: Record<PieceId, (n: number) => string>

  scoreBtn: string
  subtractAria: (name: string) => string
  addPointAria: (name: string) => string
  scoreLog: string
  noPointsYet: string
  cancelEntry: string
  restoreEntry: string
  cancelAria: string
  restoreAria: string
  recentTab: string
  recentTabHint: string
  distributeTitle: string
  distributeHint: string
  copyToPlayers: (n: number) => string
  distributeAria: (entry: string) => string
  noOtherPlayers: string
  leadingTitle: string
  /** Tooltip on the 👑 marking the winner of a trade-goods majority. */
  majorityWonTitle: string
  leads: (name: string, score: number) => string

  colors: Record<ColorKey, string>
  customColor: string
  chooseCustom: string
  inUse: (name: string) => string

  // Multiplayer / room
  playOnMultipleDevices: string
  shareGame: string
  roomTitle: string
  roomCode: string
  joinByCode: string
  enterCode: string
  join: string
  copyLink: string
  linkCopied: string
  scanToJoin: string
  scanQr: string
  scanQrHint: string
  scanCameraDenied: string
  scanNoCamera: string
  scanInvalidQr: string
  leaveRoom: string
  confirmLeaveRoom: string
  statusConnecting: string
  statusConnected: string
  statusReconnecting: string

  // Message alerts (The Messengers)
  messageAvailable: string
  messageBadgeAria: (name: string) => string
  messageDismissAria: (name: string) => string
  soundLabel: string

  // Appearance settings (in the header menu)
  languageLabel: string
  themeLabel: string
  themeLight: string
  themeDark: string
  themeSystem: string
  themeToggleAria: (current: string) => string

  // PWA update prompt
  updateAvailable: string
  refresh: string

  // Clubs
  club: string
  clubMenu: string
  createClub: string
  joinClub: string
  leaveClub: string
  leaveClubConfirm: string
  clubCodeLabel: string
  clubNameLabel: string
  clubPasswordLabel: string
  clubCodePlaceholder: string
  clubNamePlaceholder: string
  suggestCode: string
  codeRequired: string
  passwordRequired: string
  clubCodeTaken: string
  clubNotFound: string
  wrongPassword: string
  clubRateLimited: string
  clubSessionExpired: string
  clubReauthHeading: string
  clubReauthButton: string
  clubError: string
  rotateClubToken: string
  rotateClubTokenConfirm: string
  playingInClub: (name: string) => string
  notInClubHint: string
  rosterPickHint: string
  rosterEmpty: string
  nameInGameError: (name: string) => string
  nameInRosterHint: (name: string) => string
  duplicateNamesError: (name: string) => string
  leaderboardTab: string
  historyTab: string
  rosterTab: string
  leaderboardEmpty: string
  historyEmpty: string
  colWins: string
  colPlayed: string
  colWinRate: string
  colAvg: string
  colBest: string
  ariaWins: string
  ariaPlayed: string
  ariaWinRate: string
  ariaAvg: string
  ariaBest: string
  finishGame: string
  confirmFinish: string
  gameOver: string
  winnerLabel: string
  winnersLabel: string
  savedToClub: (name: string) => string
  savingToClub: string
  saveFailed: string
  retry: string
  finishedBanner: string
  viewResults: string
  renameAction: string
  deleteAction: string
  confirmDeletePlayer: (name: string) => string
  gamesPlural: (n: number) => string
  winsPlural: (n: number) => string

  // Voice assistant
  voiceAutoApply: string
  voiceHold: string
  voiceListening: string
  voiceReleaseCancels: string
  voiceThinking: string
  voiceOffline: string
  voiceMicDenied: string
  voiceInsecure: string
  voiceHeard: string
  voiceApply: string
  voiceCancel: string
  voiceNothingHeard: string
  voiceLowConfidence: string
  voiceRejected: (n: number) => string
  voiceTokenRow: (token: string, count: number) => string
  voiceErrorRate: string
  voiceErrorUnauthorized: string
  voiceErrorLocked: string
  voiceErrorUpstream: string
  voiceErrorGeneric: string
  voicePlayerAria: (name: string) => string
  voiceZeroRow: string
  voiceApplyTotal: (n: number) => string
}

export const en: Strings = {
  appTitle: 'Carcassonne',
  appSubtitle: 'Companion',
  menu: 'Menu',
  editPlayers: 'Edit players',
  resetScores: 'Reset scores',
  newGame: 'New game',
  endgamePhase: 'Endgame phase',
  endgameBadge: 'Endgame',
  confirmReset: 'Reset all scores to zero?',
  confirmNewGame: 'Start a new game? This clears players and scores.',

  playersHeading: 'Players',
  playersHint: 'Add everyone playing and pick a color for each.',
  colorLabel: 'Color',
  noPlayers: 'No players yet — add your first below.',
  playerNamePlaceholder: 'Player name',
  add: 'Add',
  startGame: 'Start game',
  defaultPlayerName: (n) => `Player ${n}`,
  removePlayerAria: (name) => `Remove ${name}`,
  playerNameAria: 'Player name',

  featuresTab: 'Features',
  goodsTab: 'Goods',
  manualTab: 'Manual',
  featureNames: {
    road: 'Road',
    city: 'City',
    cloister: 'Monastery',
    field: 'Field',
    castle: 'Castle',
    gold: 'Gold',
    message: 'Message',
    circus: 'Circus',
    acrobats: 'Acrobats',
    ringmaster: 'Ringmaster',
    fairy: 'Fairy',
    garden: 'Garden',
    abbey: 'Abbey',
    ransom: 'Ransom',
  },
  tiles: 'Tiles',
  pennants: 'Coat of arms',
  tilesAndPennants: 'Tiles + coats of arms',
  completed: 'Completed',
  surroundingTiles: 'Surrounding tiles',
  completedCities: 'Completed cities',
  roadHint: '1 point per tile. With an inn: 2 per tile when completed, 0 if not.',
  cityHint:
    'Completed: 2 per tile + 2 per coat of arms. Cathedral: 3 each when completed, 0 if not.',
  cloisterHint: '1 for the monastery + 1 per surrounding tile (max 9).',
  gardenHint: '1 for the garden + 1 per surrounding tile (max 9), like a monastery.',
  abbeyHint: '1 for the abbey + 1 per surrounding tile (max 9), like a monastery.',
  fieldHint:
    'Game end: 3 points per completed city it borders (4 with a pig), +1 per adjacent castle.',
  barnHint:
    'The barn owner scores 4 points per completed city in this field at game end.',
  barnCutHint:
    'Farmers in a field joined to a barn score only 1 point per completed city (2 with a pig).',
  currentScore: (score) => `Current: ${score} ${pluralEn(score, 'pt', 'pts')}`,
  addPoints: (n) => `Add ${n} ${pluralEn(n, 'point', 'points')}`,
  points: 'Points',
  close: 'Close',
  decreaseAria: (label) => `Decrease ${label}`,
  increaseAria: (label) => `Increase ${label}`,

  inn: 'Inn',
  cathedral: 'Cathedral',
  pig: 'Pig',
  barn: 'Barn',
  fieldModeLabel: 'Field scoring',
  barnCutShort: 'Linked',
  castleValue: 'Feature value',
  castleHint:
    'Scores the points of the completed feature that triggered the castle.',
  useRecentScore: 'Use a recent score',
  goldIngots: 'Gold ingots',
  goldHint:
    'Gold Mines: scored from the menu at game end (1–3 bars: 1 each, 4–6: 2, 7–9: 3, 10+: 4).',
  messageHint: 'Points received from a message tile (The Messengers).',
  goodNames: {
    wine: 'Wine',
    grain: 'Grain',
    cloth: 'Cloth',
  },
  recordGoods: 'Record',
  goodsTabHint:
    'Goods and gold collected during play. Score them from the menu at game end.',
  scoreTradeGoods: 'Score trade goods',
  scoreGold: 'Score gold',
  goodsMajority: (good) => `${good} majority`,
  goodsLabel: 'Goods',

  magicLabel: 'Magic figure',
  magicNone: 'None',
  mage: 'Mage',
  witch: 'Witch',

  meeples: 'Your meeples nearby',
  acrobatsCount: 'Acrobats',
  ringmasterTiles: 'Adjacent circus / acrobat tiles',
  circusHint: 'Each of your meeples by the Big Top scores the animal’s value.',
  acrobatsHint: 'Each acrobat scores 5 points for its owner.',
  ringmasterHint:
    'Scored on top of the feature: +2 per circus or acrobat tile on or next to the Ringmaster’s tile.',
  animalNames: {
    elephant: 'Elephant',
    tiger: 'Tiger',
    bear: 'Bear',
    seal: 'Seal',
    monkey: 'Monkey',
    flea: 'Flea',
  },

  fairyTurnBonus: 'Start of turn',
  fairyFeatureBonus: 'Feature bonus',
  fairyHint:
    '+1 when the fairy starts your turn beside your meeple; +3 when a feature scores with the fairy.',

  ransomHint:
    'A captured meeple is bought back for 3 points, paid to the player holding it. An exchange of prisoners is free.',
  ransomPaidByLabel: 'Paid by',
  ransomPaidToLabel: 'Paid to',
  ransomNeedsPoints: (cost) => `Needs at least ${cost} ${pluralEn(cost, 'point', 'points')} to buy back.`,
  takeRansom: (cost, name) => `Receive ${cost} from ${name}`,
  // An arrow rather than "paid to <name>": the row below already names the
  // payer, so the two lines read as "Никита — ransom → Кристина", and the
  // arrow form needs no grammatical case in either language.
  ransomTo: (name) => `${FEATURE_EMOJI.ransom} Ransom → ${name}`,
  ransomNoPayer: 'Pick who is buying a meeple back.',
  ransomNoCaptor: 'Pick who is being paid.',

  expansionsTitle: 'Expansions',
  expansionsHint: 'Pick what you’re playing — the rest stays out of the way.',
  expansionNames: {
    innsCathedrals: 'Inns & Cathedrals',
    tradersBuilders: 'Traders & Builders',
    princessDragon: 'The Princess & the Dragon',
    bridgesCastlesBazaars: 'Bridges, Castles & Bazaars',
    goldMines: 'Gold Mines',
    messages: 'The Messengers',
    mageWitch: 'The Mage & Witch',
    circus: 'Circus & Artists',
    abbot: 'The Abbot',
    abbeyMayor: 'Abbey & Mayor',
    tower: 'The Tower',
  },
  expansionDescriptions: {
    innsCathedrals: 'Inns on roads, cathedrals in cities.',
    tradersBuilders: 'Trade goods majorities and the pig.',
    princessDragon: 'The fairy: +1 each turn, +3 when a feature scores.',
    bridgesCastlesBazaars: 'Castles.',
    goldMines: 'Gold ingots, scored at game end.',
    messages: 'Auto-alerts message tiles (manual points).',
    mageWitch: 'Mage boosts and witch halves a road or city.',
    circus: 'Big Top animals, acrobats and the ringmaster.',
    abbot: 'Gardens, scored like a monastery.',
    abbeyMayor: 'Abbey tiles and barns.',
    tower: 'Buying a captured meeple back for 3 points.',
  },

  meepleSetMenu: 'Meeple set',
  meepleSetTitle: 'Meeple set',
  meepleSetHint: (players) =>
    `What to take out of the box for ${players} ${pluralEn(players, 'player', 'players')}.`,
  meepleSetPerPlayer: 'Each player takes',
  meepleSetOnTable: 'On the table',
  meepleSetInBox: 'Leave in the box',
  meepleSetInBoxHint:
    'These only ever stand on the scoreboard — this app is the scoreboard, so they would just get played by mistake.',
  meepleSetNeutral: 'neutral colour, same for everyone',
  pieceNames: {
    meeple: (n) => pluralEn(n, 'follower', 'followers'),
    abbot: (n) => pluralEn(n, 'abbot', 'abbots'),
    largeMeeple: (n) => pluralEn(n, 'large follower', 'large followers'),
    builder: (n) => pluralEn(n, 'builder', 'builders'),
    pig: (n) => pluralEn(n, 'pig', 'pigs'),
    mayor: (n) => pluralEn(n, 'mayor', 'mayors'),
    wagon: (n) => pluralEn(n, 'wagon', 'wagons'),
    barn: (n) => pluralEn(n, 'barn', 'barns'),
    abbeyTile: (n) => pluralEn(n, 'abbey tile', 'abbey tiles'),
    ringmaster: (n) => pluralEn(n, 'ringmaster', 'ringmasters'),
    messenger: (n) => pluralEn(n, 'messenger', 'messengers'),
    bridge: (n) => pluralEn(n, 'bridge', 'bridges'),
    castle: (n) => pluralEn(n, 'castle', 'castles'),
    towerFloor: (n) => pluralEn(n, 'tower floor', 'tower floors'),
    dragon: () => 'dragon',
    fairy: () => 'fairy',
    mage: () => 'mage',
    witch: () => 'witch',
    bigTop: () => 'big top',
    animals: (n) => pluralEn(n, 'animal token', 'animal tokens'),
    gold: (n) => pluralEn(n, 'gold ingot', 'gold ingots'),
    wine: (n) => pluralEn(n, 'wine token', 'wine tokens'),
    grain: (n) => pluralEn(n, 'grain token', 'grain tokens'),
    cloth: (n) => pluralEn(n, 'cloth token', 'cloth tokens'),
    messageTile: (n) => pluralEn(n, 'message tile', 'message tiles'),
  },

  scoreBtn: 'Score',
  subtractAria: (name) => `Subtract a point from ${name}`,
  addPointAria: (name) => `Add a point to ${name}`,
  scoreLog: 'Score log',
  noPointsYet: 'No points scored yet.',
  cancelEntry: 'cancel',
  restoreEntry: 'restore',
  cancelAria: 'Cancel this entry',
  restoreAria: 'Restore this entry',
  recentTab: 'Recent',
  recentTabHint: 'Tap a recent feature to copy it onto this player.',
  distributeTitle: 'Copy to players',
  distributeHint: 'Give a copy of this entry to the players you pick.',
  copyToPlayers: (n) => (n === 0 ? 'Pick players' : `Copy to ${n} ${n === 1 ? 'player' : 'players'}`),
  distributeAria: (entry) => `Copy to other players: ${entry}`,
  noOtherPlayers: 'No other players to copy to.',
  leadingTitle: 'Leading',
  majorityWonTitle: 'Took this majority',
  leads: (name, score) =>
    `${name} leads with ${score} ${pluralEn(score, 'pt', 'pts')}`,

  colors: {
    red: 'Red',
    blue: 'Blue',
    yellow: 'Yellow',
    green: 'Green',
    black: 'Black',
    pink: 'Pink',
    gray: 'Gray',
  },
  customColor: 'Custom color',
  chooseCustom: 'Choose a custom color',
  inUse: (name) => `${name} (in use)`,

  playOnMultipleDevices: 'Play on multiple devices',
  shareGame: 'Share game',
  roomTitle: 'Shared game',
  roomCode: 'Room code',
  joinByCode: 'Join by code',
  enterCode: 'Enter code',
  join: 'Join',
  copyLink: 'Copy link',
  linkCopied: 'Copied!',
  scanToJoin: 'Scan to join',
  scanQr: 'Scan QR',
  scanQrHint: 'Point at the room QR',
  scanCameraDenied: 'Camera access denied. Enable it in settings, or join by code.',
  scanNoCamera: 'No camera available. Join by code instead.',
  scanInvalidQr: "That's not a room QR.",
  leaveRoom: 'Leave room',
  confirmLeaveRoom: 'Leave this shared game? Your device returns to solo play.',
  statusConnecting: 'Connecting…',
  statusConnected: 'Live',
  statusReconnecting: 'Reconnecting…',

  messageAvailable: '📜 A message is available!',
  messageBadgeAria: (name) => `${name} — open message`,
  messageDismissAria: (name) => `${name} — dismiss message`,
  soundLabel: 'Sound',

  languageLabel: 'Language',
  themeLabel: 'Theme',
  themeLight: 'Light',
  themeDark: 'Dark',
  themeSystem: 'System',
  themeToggleAria: (current) => `Theme: ${current}. Tap to switch.`,

  updateAvailable: 'A new version is available.',
  refresh: 'Refresh',

  club: 'Club',
  clubMenu: 'Club 🏆',
  createClub: 'Create club',
  joinClub: 'Join club',
  leaveClub: 'Leave club',
  leaveClubConfirm: 'Leave this club on this device?',
  clubCodeLabel: 'Club code',
  clubNameLabel: 'Name',
  clubPasswordLabel: 'Password',
  clubCodePlaceholder: 'e.g. FRIDAY-KNIGHTS',
  clubNamePlaceholder: 'Optional display name',
  suggestCode: 'Suggest',
  codeRequired: 'Enter a club code.',
  passwordRequired: 'Enter a password.',
  clubCodeTaken: 'That club code is taken.',
  clubNotFound: 'Club not found.',
  wrongPassword: 'Wrong password.',
  clubRateLimited: 'Too many attempts — wait a minute and try again.',
  clubSessionExpired: 'Your club session expired — enter the password again.',
  clubReauthHeading: 'Re-enter the club password',
  clubReauthButton: 'Continue',
  clubError: "Couldn't reach the club. Try again.",
  rotateClubToken: 'Sign out other devices',
  rotateClubTokenConfirm: 'Everyone else will have to enter the club password again. Continue?',
  playingInClub: (name) => `Playing in ${name}`,
  notInClubHint: 'Create or join a club to pick saved players and keep a leaderboard.',
  rosterPickHint: 'Tap a saved player to add them, or type a new name.',
  rosterEmpty: 'No saved players yet.',
  nameInGameError: (name) => `${name} is already playing — choose a different name.`,
  nameInRosterHint: (name) => `${name} is in your club:`,
  duplicateNamesError: (name) => `Two players are named "${name}" — names must be unique in a club.`,
  leaderboardTab: 'Leaderboard',
  historyTab: 'History',
  rosterTab: 'Players',
  leaderboardEmpty: 'No finished games yet.',
  historyEmpty: 'No finished games yet.',
  colWins: 'W',
  colPlayed: 'GP',
  colWinRate: 'Win%',
  colAvg: 'Avg',
  colBest: 'Best',
  ariaWins: 'Wins',
  ariaPlayed: 'Games played',
  ariaWinRate: 'Win rate',
  ariaAvg: 'Average score',
  ariaBest: 'Best score',
  finishGame: 'Finish game',
  confirmFinish: 'Finish this game and save the result to the club?',
  gameOver: 'Game over',
  winnerLabel: 'Winner',
  winnersLabel: 'Winners',
  savedToClub: (name) => `Saved to ${name}`,
  savingToClub: 'Saving…',
  saveFailed: "Couldn't save to the club.",
  retry: 'Retry',
  finishedBanner: 'Game finished',
  viewResults: 'View results',
  renameAction: 'Rename',
  deleteAction: 'Delete',
  confirmDeletePlayer: (name) => `Remove ${name} from the roster? Past games stay in history.`,
  gamesPlural: (n) => pluralEn(n, 'game', 'games'),
  winsPlural: (n) => pluralEn(n, 'win', 'wins'),

  voiceAutoApply: 'Apply voice instantly',
  voiceHold: 'Hold to speak',
  voiceListening: 'Listening…',
  voiceReleaseCancels: 'Release to cancel',
  voiceThinking: 'Working it out…',
  voiceOffline: 'Voice needs a connection',
  voiceMicDenied: 'Microphone access is blocked — enable it in your browser settings',
  voiceInsecure: 'Voice needs a secure (HTTPS) address — the microphone is unavailable here',
  voiceHeard: 'Heard',
  voiceApply: 'Apply',
  voiceCancel: 'Cancel',
  voiceNothingHeard: "Didn't catch anything to score",
  voiceLowConfidence: 'Underlined words were unclear — check them',
  voiceRejected: (n) => `${n} ${n === 1 ? 'command' : 'commands'} could not be read`,
  voiceTokenRow: (token, count) => `${token} ×${count}`,
  voiceErrorRate: 'Too many requests — wait a moment',
  voiceErrorUnauthorized: 'Voice needs a club sign-in — enter your club password again',
  voiceErrorLocked: "Voice isn't enabled for this club",
  voiceErrorUpstream: 'Speech service is unavailable',
  voiceErrorGeneric: 'Something went wrong — try again',
  voicePlayerAria: (name) => `Player: ${name}`,
  voiceZeroRow: "Zero points — this row won't be applied",
  voiceApplyTotal: (n) => `Apply ${n > 0 ? '+' : ''}${n}`,
}

// Russian uses the official Carcassonne (Hobby World) rule terms:
// Дорога, Город, Монастырь, Поле, щит (pennant/shield), тайл (tile).
export const ru: Strings = {
  appTitle: 'Каркассон',
  appSubtitle: 'Помощник',
  menu: 'Меню',
  editPlayers: 'Изменить игроков',
  resetScores: 'Сбросить очки',
  newGame: 'Новая игра',
  endgamePhase: 'Финальный подсчёт',
  endgameBadge: 'Финал',
  confirmReset: 'Сбросить все очки до нуля?',
  confirmNewGame: 'Начать новую игру? Игроки и очки будут удалены.',

  playersHeading: 'Игроки',
  playersHint: 'Добавьте всех игроков и выберите цвет для каждого.',
  colorLabel: 'Цвет',
  noPlayers: 'Пока нет игроков — добавьте первого ниже.',
  playerNamePlaceholder: 'Имя игрока',
  add: 'Добавить',
  startGame: 'Начать игру',
  defaultPlayerName: (n) => `Игрок ${n}`,
  removePlayerAria: (name) => `Удалить ${name}`,
  playerNameAria: 'Имя игрока',

  featuresTab: 'Объекты',
  goodsTab: 'Товары',
  manualTab: 'Вручную',
  featureNames: {
    road: 'Дорога',
    city: 'Город',
    cloister: 'Монастырь',
    field: 'Поле',
    castle: 'Замок',
    gold: 'Золото',
    message: 'Послание',
    circus: 'Цирк',
    acrobats: 'Акробаты',
    ringmaster: 'Директор',
    fairy: 'Фея',
    garden: 'Сад',
    abbey: 'Аббатство',
    ransom: 'Выкуп',
  },
  tiles: 'Тайлы',
  pennants: 'Щиты',
  tilesAndPennants: 'Тайлы + щиты',
  completed: 'Завершён',
  surroundingTiles: 'Тайлы вокруг',
  completedCities: 'Завершённые города',
  roadHint:
    '1 очко за тайл. С трактиром: 2 за тайл если завершена, иначе 0.',
  cityHint:
    'Завершённый: 2 за тайл + 2 за щит. С собором: по 3 если завершён, иначе 0.',
  cloisterHint:
    '1 за монастырь + 1 за каждый соседний тайл (максимум 9).',
  gardenHint:
    '1 за сад + 1 за каждый соседний тайл (максимум 9), как монастырь.',
  abbeyHint:
    '1 за аббатство + 1 за каждый соседний тайл (максимум 9), как монастырь.',
  fieldHint:
    'В конце игры: 3 очка за каждый завершённый город рядом (4 со свиньёй), +1 за каждый соседний замок.',
  barnHint:
    'Владелец амбара получает 4 очка за каждый завершённый город этого поля в конце игры.',
  barnCutHint:
    'Фермеры в поле, присоединённом к амбару, получают лишь 1 очко за завершённый город (2 со свиньёй).',
  currentScore: (score) =>
    `Сейчас: ${score} ${pluralRu(score, ['очко', 'очка', 'очков'])}`,
  addPoints: (n) =>
    `Добавить ${n} ${pluralRu(n, ['очко', 'очка', 'очков'])}`,
  points: 'Очки',
  close: 'Закрыть',
  decreaseAria: (label) => `Уменьшить: ${label}`,
  increaseAria: (label) => `Увеличить: ${label}`,

  inn: 'Трактир',
  cathedral: 'Собор',
  pig: 'Свинья',
  barn: 'Амбар',
  fieldModeLabel: 'Подсчёт поля',
  barnCutShort: 'Связь',
  castleValue: 'Очки объекта',
  castleHint: 'Начисляет очки завершённого объекта, который активировал замок.',
  useRecentScore: 'Выбрать из недавних',
  goldIngots: 'Слитки золота',
  goldHint:
    'Золотые жилы: подсчёт через меню в конце игры (1–3 слитка: по 1, 4–6: по 2, 7–9: по 3, 10+: по 4).',
  messageHint: 'Очки, полученные от послания (Гонцы).',
  goodNames: {
    wine: 'Вино',
    grain: 'Зерно',
    cloth: 'Ткань',
  },
  recordGoods: 'Записать',
  goodsTabHint:
    'Товары и золото, собранные за игру. Подсчитайте их через меню в конце игры.',
  scoreTradeGoods: 'Подсчитать товары',
  scoreGold: 'Подсчитать золото',
  goodsMajority: (good) => `Большинство: ${good}`,
  goodsLabel: 'Товары',

  magicLabel: 'Магия',
  magicNone: 'Нет',
  mage: 'Маг',
  witch: 'Ведьма',

  meeples: 'Ваши миплы рядом',
  acrobatsCount: 'Акробаты',
  ringmasterTiles: 'Соседние тайлы цирка / акробатов',
  circusHint: 'Каждый ваш мипл у шатра приносит очки, равные значению животного.',
  acrobatsHint: 'Каждый акробат приносит владельцу 5 очков.',
  ringmasterHint:
    'Начисляется сверх объекта: +2 за каждый тайл цирка или акробатов на тайле директора или рядом с ним.',
  animalNames: {
    elephant: 'Слон',
    tiger: 'Тигр',
    bear: 'Медведь',
    seal: 'Тюлень',
    monkey: 'Обезьяна',
    flea: 'Блоха',
  },

  fairyTurnBonus: 'В начале хода',
  fairyFeatureBonus: 'Бонус за объект',
  fairyHint:
    '+1, если в начале хода фея рядом с вашим миплом; +3 при подсчёте объекта с феей.',

  ransomHint:
    'Выкуп одного пленника: 3 очка тому, кто его захватил. Обмен пленниками бесплатен.',
  ransomPaidByLabel: 'Кто платит',
  ransomPaidToLabel: 'Кому платим',
  ransomNeedsPoints: (cost) =>
    `Для выкупа нужно минимум ${cost} ${pluralRu(cost, ['очко', 'очка', 'очков'])}.`,
  takeRansom: (cost, name) =>
    `Получить ${cost} ${pluralRu(cost, ['очко', 'очка', 'очков'])}: ${name}`,
  ransomTo: (name) => `${FEATURE_EMOJI.ransom} Выкуп → ${name}`,
  ransomNoPayer: 'Выберите, кто выкупает мипла.',
  ransomNoCaptor: 'Выберите, кому платить.',

  expansionsTitle: 'Дополнения',
  expansionsHint: 'Выберите, во что играете — лишнее не будет мешать.',
  expansionNames: {
    innsCathedrals: 'Трактиры и соборы',
    tradersBuilders: 'Купцы и строители',
    princessDragon: 'Принцесса и дракон',
    bridgesCastlesBazaars: 'Мосты, замки и базары',
    goldMines: 'Золотые жилы',
    messages: 'Гонцы',
    mageWitch: 'Маг и ведьма',
    circus: 'Цирк',
    abbot: 'Аббат',
    abbeyMayor: 'Аббатство и мэр',
    tower: 'Башня',
  },
  expansionDescriptions: {
    innsCathedrals: 'Трактиры на дорогах, соборы в городах.',
    tradersBuilders: 'Большинство товаров и свинья.',
    princessDragon: 'Фея: +1 за ход, +3 при подсчёте объекта.',
    bridgesCastlesBazaars: 'Замки.',
    goldMines: 'Слитки золота, подсчёт в конце игры.',
    messages: 'Оповещает о тайлах посланий (очки вручную).',
    mageWitch: 'Маг усиливает, ведьма уменьшает дорогу или город.',
    circus: 'Животные шатра, акробаты и директор цирка.',
    abbot: 'Сады, считаются как монастырь.',
    abbeyMayor: 'Тайлы аббатств и амбары.',
    tower: 'Выкуп захваченного мипла за 3 очка.',
  },

  meepleSetMenu: 'Набор миплов',
  meepleSetTitle: 'Набор миплов',
  meepleSetHint: (players) =>
    `Что достать из коробки на ${players} ${pluralRu(players, ['игрока', 'игроков', 'игроков'])}.`,
  meepleSetPerPlayer: 'Каждый игрок берёт',
  meepleSetOnTable: 'На стол',
  meepleSetInBox: 'Оставить в коробке',
  meepleSetInBoxHint:
    'Они стоят только на дорожке очков — её заменяет приложение, так что иначе их случайно выставят на поле.',
  meepleSetNeutral: 'нейтральный цвет, общий для всех',
  pieceNames: {
    meeple: (n) => pluralRu(n, ['мипл', 'мипла', 'миплов']),
    abbot: (n) => pluralRu(n, ['аббат', 'аббата', 'аббатов']),
    largeMeeple: (n) =>
      pluralRu(n, ['большой мипл', 'больших мипла', 'больших миплов']),
    builder: (n) => pluralRu(n, ['строитель', 'строителя', 'строителей']),
    pig: (n) => pluralRu(n, ['свинья', 'свиньи', 'свиней']),
    mayor: (n) => pluralRu(n, ['мэр', 'мэра', 'мэров']),
    wagon: (n) => pluralRu(n, ['повозка', 'повозки', 'повозок']),
    barn: (n) => pluralRu(n, ['амбар', 'амбара', 'амбаров']),
    abbeyTile: (n) =>
      pluralRu(n, ['тайл аббатства', 'тайла аббатства', 'тайлов аббатства']),
    ringmaster: (n) =>
      pluralRu(n, ['директор цирка', 'директора цирка', 'директоров цирка']),
    messenger: (n) => pluralRu(n, ['гонец', 'гонца', 'гонцов']),
    bridge: (n) => pluralRu(n, ['мост', 'моста', 'мостов']),
    castle: (n) => pluralRu(n, ['замок', 'замка', 'замков']),
    towerFloor: (n) =>
      pluralRu(n, ['этаж башни', 'этажа башни', 'этажей башни']),
    dragon: () => 'дракон',
    fairy: () => 'фея',
    mage: () => 'маг',
    witch: () => 'ведьма',
    bigTop: () => 'шатёр',
    animals: (n) =>
      pluralRu(n, ['жетон животного', 'жетона животных', 'жетонов животных']),
    gold: (n) => pluralRu(n, ['слиток золота', 'слитка золота', 'слитков золота']),
    wine: (n) => pluralRu(n, ['жетон вина', 'жетона вина', 'жетонов вина']),
    grain: (n) => pluralRu(n, ['жетон зерна', 'жетона зерна', 'жетонов зерна']),
    cloth: (n) => pluralRu(n, ['жетон ткани', 'жетона ткани', 'жетонов ткани']),
    messageTile: (n) =>
      pluralRu(n, ['тайл послания', 'тайла послания', 'тайлов послания']),
  },

  scoreBtn: 'Счёт',
  subtractAria: (name) => `Отнять очко у ${name}`,
  addPointAria: (name) => `Добавить очко: ${name}`,
  scoreLog: 'История очков',
  noPointsYet: 'Очки ещё не начислены.',
  cancelEntry: 'отменить',
  restoreEntry: 'вернуть',
  cancelAria: 'Отменить эту запись',
  restoreAria: 'Вернуть эту запись',
  recentTab: 'Недавние',
  recentTabHint: 'Нажмите на недавний объект, чтобы скопировать его этому игроку.',
  distributeTitle: 'Скопировать игрокам',
  distributeHint: 'Выдайте копию этой записи выбранным игрокам.',
  copyToPlayers: (n) =>
    n === 0 ? 'Выберите игроков' : `Скопировать ${n} ${pluralRu(n, ['игроку', 'игрокам', 'игрокам'])}`,
  distributeAria: (entry) => `Скопировать другим игрокам: ${entry}`,
  noOtherPlayers: 'Нет других игроков для копирования.',
  leadingTitle: 'Лидер',
  majorityWonTitle: 'Забрал большинство',
  leads: (name, score) =>
    `${name} лидирует: ${score} ${pluralRu(score, ['очко', 'очка', 'очков'])}`,

  colors: {
    red: 'Красный',
    blue: 'Синий',
    yellow: 'Жёлтый',
    green: 'Зелёный',
    black: 'Чёрный',
    pink: 'Розовый',
    gray: 'Серый',
  },
  customColor: 'Свой цвет',
  chooseCustom: 'Выберите свой цвет',
  inUse: (name) => `${name} (занят)`,

  playOnMultipleDevices: 'Играть на нескольких устройствах',
  shareGame: 'Поделиться игрой',
  roomTitle: 'Общая игра',
  roomCode: 'Код комнаты',
  joinByCode: 'Войти по коду',
  enterCode: 'Введите код',
  join: 'Войти',
  copyLink: 'Скопировать ссылку',
  linkCopied: 'Скопировано!',
  scanToJoin: 'Отсканируйте, чтобы войти',
  scanQr: 'Сканировать QR',
  scanQrHint: 'Наведите на QR-код комнаты',
  scanCameraDenied: 'Доступ к камере запрещён. Разрешите его в настройках или войдите по коду.',
  scanNoCamera: 'Камера недоступна. Войдите по коду.',
  scanInvalidQr: 'Это не QR-код комнаты.',
  leaveRoom: 'Выйти из комнаты',
  confirmLeaveRoom: 'Выйти из общей игры? Устройство вернётся к одиночной игре.',
  statusConnecting: 'Подключение…',
  statusConnected: 'В сети',
  statusReconnecting: 'Переподключение…',

  messageAvailable: '📜 Появилось послание!',
  messageBadgeAria: (name) => `${name} — открыть послание`,
  messageDismissAria: (name) => `${name} — убрать послание`,
  soundLabel: 'Звук',

  languageLabel: 'Язык',
  themeLabel: 'Тема',
  themeLight: 'Светлая',
  themeDark: 'Тёмная',
  themeSystem: 'Системная',
  themeToggleAria: (current) => `Тема: ${current}. Нажмите, чтобы сменить.`,

  updateAvailable: 'Доступно обновление.',
  refresh: 'Обновить',

  club: 'Клуб',
  clubMenu: 'Клуб 🏆',
  createClub: 'Создать клуб',
  joinClub: 'Войти в клуб',
  leaveClub: 'Выйти из клуба',
  leaveClubConfirm: 'Выйти из клуба на этом устройстве?',
  clubCodeLabel: 'Код клуба',
  clubNameLabel: 'Название',
  clubPasswordLabel: 'Пароль',
  clubCodePlaceholder: 'напр. FRIDAY-KNIGHTS',
  clubNamePlaceholder: 'Название (необязательно)',
  suggestCode: 'Сгенерировать',
  codeRequired: 'Введите код клуба.',
  passwordRequired: 'Введите пароль.',
  clubCodeTaken: 'Такой код клуба уже занят.',
  clubNotFound: 'Клуб не найден.',
  wrongPassword: 'Неверный пароль.',
  clubRateLimited: 'Слишком много попыток — подождите минуту.',
  clubSessionExpired: 'Сессия клуба истекла — введите пароль клуба заново.',
  clubReauthHeading: 'Введите пароль клуба заново',
  clubReauthButton: 'Продолжить',
  clubError: 'Не удалось связаться с клубом. Попробуйте ещё раз.',
  rotateClubToken: 'Выйти на других устройствах',
  rotateClubTokenConfirm: 'Остальным придётся снова ввести пароль клуба. Продолжить?',
  playingInClub: (name) => `Клуб: ${name}`,
  notInClubHint: 'Создайте клуб или войдите, чтобы выбирать сохранённых игроков и вести таблицу лидеров.',
  rosterPickHint: 'Нажмите на сохранённого игрока, чтобы добавить его, или введите новое имя.',
  rosterEmpty: 'Пока нет сохранённых игроков.',
  nameInGameError: (name) => `${name} уже в игре — выберите другое имя.`,
  nameInRosterHint: (name) => `${name} есть в клубе:`,
  duplicateNamesError: (name) => `Два игрока с именем «${name}» — в клубе имена должны быть уникальными.`,
  leaderboardTab: 'Таблица лидеров',
  historyTab: 'История',
  rosterTab: 'Игроки',
  leaderboardEmpty: 'Ещё нет завершённых игр.',
  historyEmpty: 'Ещё нет завершённых игр.',
  colWins: 'П',
  colPlayed: 'И',
  colWinRate: '%П',
  colAvg: 'Ср.',
  colBest: 'Рек.',
  ariaWins: 'Победы',
  ariaPlayed: 'Сыграно игр',
  ariaWinRate: 'Процент побед',
  ariaAvg: 'Средний счёт',
  ariaBest: 'Лучший счёт',
  finishGame: 'Завершить игру',
  confirmFinish: 'Завершить игру и сохранить результат в клуб?',
  gameOver: 'Игра завершена',
  winnerLabel: 'Победитель',
  winnersLabel: 'Победители',
  savedToClub: (name) => `Сохранено в «${name}»`,
  savingToClub: 'Сохранение…',
  saveFailed: 'Не удалось сохранить в клуб.',
  retry: 'Повторить',
  finishedBanner: 'Игра завершена',
  viewResults: 'Показать результаты',
  renameAction: 'Переименовать',
  deleteAction: 'Удалить',
  confirmDeletePlayer: (name) => `Удалить ${name} из состава? Прошлые игры останутся в истории.`,
  gamesPlural: (n) => pluralRu(n, ['игра', 'игры', 'игр']),
  winsPlural: (n) => pluralRu(n, ['победа', 'победы', 'побед']),

  voiceAutoApply: 'Применять голос сразу',
  voiceHold: 'Удерживайте, чтобы говорить',
  voiceListening: 'Слушаю…',
  voiceReleaseCancels: 'Отпустите, чтобы отменить',
  voiceThinking: 'Разбираю…',
  voiceOffline: 'Голосу нужна сеть',
  voiceMicDenied: 'Доступ к микрофону заблокирован — разрешите его в настройках браузера',
  voiceInsecure: 'Голосу нужен защищённый адрес (HTTPS) — микрофон здесь недоступен',
  voiceHeard: 'Услышано',
  voiceApply: 'Применить',
  voiceCancel: 'Отмена',
  voiceNothingHeard: 'Не расслышал, что начислить',
  voiceLowConfidence: 'Подчёркнутые слова расслышаны неуверенно — проверьте',
  voiceRejected: (n) => `${n} ${pluralRu(n, ['команду', 'команды', 'команд'])} не удалось разобрать`,
  voiceTokenRow: (token, count) => `${token} ×${count}`,
  voiceErrorRate: 'Слишком много запросов — подождите немного',
  voiceErrorUnauthorized: 'Для голоса нужен вход в клуб — введите пароль клуба заново',
  voiceErrorLocked: 'Голос не подключён для этого клуба',
  voiceErrorUpstream: 'Сервис распознавания недоступен',
  voiceErrorGeneric: 'Что-то пошло не так — попробуйте ещё раз',
  voicePlayerAria: (name) => `Игрок: ${name}`,
  voiceZeroRow: 'Ноль очков — эта строка не будет применена',
  voiceApplyTotal: (n) => `Применить ${n > 0 ? '+' : ''}${n}`,
}

const TABLES: Record<Lang, Strings> = { en, ru }

/* ------------------------------------------------------------------ *
 * Score-log label formatting (localized, with feature emoji)
 * ------------------------------------------------------------------ */

export function formatDescriptor(desc: ScoreDescriptor, lang: Lang): string {
  if (lang === 'ru') return formatRu(desc)
  return formatEn(desc)
}

/** Trailing mage/witch emoji for a road/city label (Mage & Witch). */
function magicSuffix(magic: MagicFigure): string {
  if (magic === 'mage') return ` ${MAGE_EMOJI}`
  if (magic === 'witch') return ` ${WITCH_EMOJI}`
  return ''
}

/** Russian token names, lowercase — they appear mid-phrase in the goods
 *  majority label and capitalized in the token label. Official rule terms. */
const RU_GOOD_NAMES: Record<GoodType, string> = {
  wine: 'вино',
  grain: 'зерно',
  cloth: 'ткань',
}

const RU_TOKEN_NAMES: Record<TokenType, string> = { ...RU_GOOD_NAMES, gold: 'золото' }

function formatEn(d: ScoreDescriptor): string {
  switch (d.kind) {
    case 'road': {
      const t = d.tiles
      const inn = d.inn ? ` ${INN_EMOJI}` : ''
      return `${FEATURE_EMOJI.road} Road${inn}${magicSuffix(d.magic)} (${t} ${pluralEn(t, 'tile', 'tiles')})`
    }
    case 'city': {
      const t = d.tiles
      const penn =
        d.pennants > 0
          ? `, ${d.pennants} ${pluralEn(d.pennants, 'coat of arms', 'coats of arms')}`
          : ''
      const cath = d.cathedral ? ` ${CATHEDRAL_EMOJI}` : ''
      const state = d.completed ? 'completed' : 'incomplete'
      return `${FEATURE_EMOJI.city} City${cath}${magicSuffix(d.magic)} ${state} (${t} ${pluralEn(t, 'tile', 'tiles')}${penn})`
    }
    case 'cloister':
      return d.completed
        ? `${FEATURE_EMOJI.cloister} Monastery completed (9)`
        : `${FEATURE_EMOJI.cloister} Monastery (${d.surrounding} surrounding ${pluralEn(d.surrounding, 'tile', 'tiles')})`
    case 'garden':
      return `${FEATURE_EMOJI.garden} Garden (${d.surrounding} surrounding ${pluralEn(d.surrounding, 'tile', 'tiles')})`
    case 'abbey':
      return d.completed
        ? `${FEATURE_EMOJI.abbey} Abbey completed (9)`
        : `${FEATURE_EMOJI.abbey} Abbey (${d.surrounding} surrounding ${pluralEn(d.surrounding, 'tile', 'tiles')})`
    case 'field': {
      const castles = d.castles > 0 ? `, ${d.castles} ${FEATURE_EMOJI.castle}` : ''
      const cities = `${d.cities} completed ${pluralEn(d.cities, 'city', 'cities')}${castles}`
      if (d.mode === 'barn') return `${BARN_EMOJI} Barn (${cities})`
      const pig = d.pig ? ` ${PIG_EMOJI}` : ''
      if (d.mode === 'barnCut')
        return `${FEATURE_EMOJI.field} Field${pig} joined to a barn (${cities})`
      return `${FEATURE_EMOJI.field} Field${pig} (${cities})`
    }
    case 'castle':
      return `${FEATURE_EMOJI.castle} Castle (${d.value})`
    case 'gold':
      return `${FEATURE_EMOJI.gold} Gold`
    case 'message':
      return `${FEATURE_EMOJI.message} Message`
    case 'circus':
      return `${FEATURE_EMOJI.circus} Circus (${ANIMAL_EMOJI[d.animal]} ×${d.meeples})`
    case 'acrobats':
      return `${FEATURE_EMOJI.acrobats} Acrobats ×${d.count}`
    case 'ringmaster':
      return `${FEATURE_EMOJI.ringmaster} Ringmaster (${d.tiles} ${pluralEn(d.tiles, 'tile', 'tiles')})`
    case 'fairy':
      return d.bonus === 1
        ? `${FEATURE_EMOJI.fairy} Fairy +1 (start of turn)`
        : `${FEATURE_EMOJI.fairy} Fairy +3 (feature)`
    case 'goodsBonus':
      // How many tokens this consumed is shown by the log row's own debit chip
      // (`tokenSpend`), not spelled into the label.
      return `${GOODS_EMOJI[d.good]} ${capitalize(d.good)} majority`
    case 'token':
      return `${TOKEN_EMOJI[d.token]} ${capitalize(d.token)} ×${d.count}`
    case 'ransom':
      // Two rows, one on each player. Which side this is has to be in the
      // label: the amounts alone (−3 and +3) read as an unrelated deduction
      // and an unrelated award once other entries land between them.
      return d.role === 'paid'
        ? `${FEATURE_EMOJI.ransom} Ransom paid`
        : `${FEATURE_EMOJI.ransom} Ransom received`
    case 'manual':
      return `${FEATURE_EMOJI.manual} Manual ${d.amount > 0 ? '+' : ''}${d.amount}`
  }
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1)
}

function formatRu(d: ScoreDescriptor): string {
  switch (d.kind) {
    case 'road': {
      const t = d.tiles
      const inn = d.inn ? ` ${INN_EMOJI}` : ''
      return `${FEATURE_EMOJI.road} Дорога${inn}${magicSuffix(d.magic)} (${t} ${pluralRu(t, ['тайл', 'тайла', 'тайлов'])})`
    }
    case 'city': {
      const t = d.tiles
      const penn =
        d.pennants > 0
          ? `, ${d.pennants} ${pluralRu(d.pennants, ['щит', 'щита', 'щитов'])}`
          : ''
      const cath = d.cathedral ? ` ${CATHEDRAL_EMOJI}` : ''
      const state = d.completed ? 'завершён' : 'незавершён'
      return `${FEATURE_EMOJI.city} Город${cath}${magicSuffix(d.magic)} ${state} (${t} ${pluralRu(t, ['тайл', 'тайла', 'тайлов'])}${penn})`
    }
    case 'cloister':
      return d.completed
        ? `${FEATURE_EMOJI.cloister} Монастырь завершён (9)`
        : `${FEATURE_EMOJI.cloister} Монастырь (${d.surrounding} ${pluralRu(d.surrounding, ['тайл', 'тайла', 'тайлов'])} вокруг)`
    case 'garden':
      return `${FEATURE_EMOJI.garden} Сад (${d.surrounding} ${pluralRu(d.surrounding, ['тайл', 'тайла', 'тайлов'])} вокруг)`
    case 'abbey':
      return d.completed
        ? `${FEATURE_EMOJI.abbey} Аббатство завершено (9)`
        : `${FEATURE_EMOJI.abbey} Аббатство (${d.surrounding} ${pluralRu(d.surrounding, ['тайл', 'тайла', 'тайлов'])} вокруг)`
    case 'field': {
      const castles = d.castles > 0 ? `, ${d.castles} ${FEATURE_EMOJI.castle}` : ''
      const cities = `${d.cities} ${pluralRu(d.cities, ['завершённый город', 'завершённых города', 'завершённых городов'])}${castles}`
      if (d.mode === 'barn') return `${BARN_EMOJI} Амбар (${cities})`
      const pig = d.pig ? ` ${PIG_EMOJI}` : ''
      if (d.mode === 'barnCut')
        return `${FEATURE_EMOJI.field} Поле${pig}, присоединено к амбару (${cities})`
      return `${FEATURE_EMOJI.field} Поле${pig} (${cities})`
    }
    case 'castle':
      return `${FEATURE_EMOJI.castle} Замок (${d.value})`
    case 'gold':
      return `${FEATURE_EMOJI.gold} Золото`
    case 'message':
      return `${FEATURE_EMOJI.message} Послание`
    case 'circus':
      return `${FEATURE_EMOJI.circus} Цирк (${ANIMAL_EMOJI[d.animal]} ×${d.meeples})`
    case 'acrobats':
      return `${FEATURE_EMOJI.acrobats} Акробаты ×${d.count}`
    case 'ringmaster':
      return `${FEATURE_EMOJI.ringmaster} Директор (${d.tiles} ${pluralRu(d.tiles, ['тайл', 'тайла', 'тайлов'])})`
    case 'fairy':
      return d.bonus === 1
        ? `${FEATURE_EMOJI.fairy} Фея +1 (начало хода)`
        : `${FEATURE_EMOJI.fairy} Фея +3 (объект)`
    case 'goodsBonus':
      return `${GOODS_EMOJI[d.good]} Большинство: ${RU_GOOD_NAMES[d.good]}`
    case 'token':
      return `${TOKEN_EMOJI[d.token]} ${capitalize(RU_TOKEN_NAMES[d.token])} ×${d.count}`
    case 'ransom':
      return d.role === 'paid'
        ? `${FEATURE_EMOJI.ransom} Выкуп пленника`
        : `${FEATURE_EMOJI.ransom} Выкуп получен`
    case 'manual':
      return `${FEATURE_EMOJI.manual} Вручную ${d.amount > 0 ? '+' : ''}${d.amount}`
  }
}

/* ------------------------------------------------------------------ *
 * Language context
 * ------------------------------------------------------------------ */

function detectInitialLang(): Lang {
  try {
    const stored = localStorage.getItem(STORAGE_KEY)
    if (stored === 'en' || stored === 'ru') return stored
  } catch {
    // ignore
  }
  try {
    if (navigator.language?.toLowerCase().startsWith('ru')) return 'ru'
  } catch {
    // ignore
  }
  return 'en'
}

interface I18nContextValue {
  lang: Lang
  setLang: (lang: Lang) => void
  t: Strings
}

const I18nContext = createContext<I18nContextValue | null>(null)

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(() => detectInitialLang())

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, lang)
    } catch {
      // ignore
    }
    document.documentElement.lang = lang
  }, [lang])

  const value: I18nContextValue = {
    lang,
    setLang: setLangState,
    t: TABLES[lang],
  }

  return createElement(I18nContext.Provider, { value }, children)
}

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext)
  if (!ctx) throw new Error('useI18n must be used within a LanguageProvider')
  return ctx
}
