// ═══════════════════════════════════════════════════════════════════════════
//  SOLSCANNER v7 FINAL — Solana Memecoin Intelligence Terminal
//  ─────────────────────────────────────────────────────────────────────────
//  HOW TO RUN LOCALLY (required for real data — StackBlitz blocks APIs):
//
//  1. Download project from StackBlitz (download icon top-left)
//  2. Unzip anywhere on your computer
//  3. Install Node.js from nodejs.org if you don't have it
//  4. Open terminal, navigate to project folder:  cd path/to/project
//  5. Run: npm install
//  6. Rename .env.example to .env and fill in your API keys
//  7. Run: npm run dev
//  8. Open: http://localhost:5173
//
//  API KEYS NEEDED:
//  • Helius  — free at helius.dev  (on-chain data: mint, holders, LP)
//  • Birdeye — free at birdeye.so/api  (real candle charts)
//
//  WHAT THIS DOES:
//  • Scans 60+ DexScreener search terms every 45s for new Solana tokens
//  • Filters spam, dead pools, zero-volume tokens automatically
//  • Scores each token: Gem Score (opportunity) + Rug Score (danger)
//  • Verdict recalibrated: ~5% STRONG BUY, ~15% BUY, ~50% WATCH, ~25% AVOID
//  • HOT RIGHT NOW — top 3 momentum coins pinned above the table
//  • Live price refresh every 12s (independent of full scan)
//  • Animated feed — new coins slide in, prices flash on change
//  • Age urgency — red pulsing timer for coins under 5 minutes old
//  • Volume velocity — see if volume is accelerating RIGHT NOW
//  • Full detail panel: live chart, trade buttons, scores, flags, history
//  • Watchlist, blacklist, verdict history with P&L tracking
//  • Browser notifications for BUY / STRONG BUY signals
// ═══════════════════════════════════════════════════════════════════════════

import { useState, useEffect, useRef, useCallback, useMemo } from "react";

// ─── CONFIGURATION ────────────────────────────────────────────────────────────
// Keys are read from environment variables first, then fall back to defaults.
// Set these in your .env file:  VITE_HELIUS_API_KEY and VITE_BIRDEYE_API_KEY
const HELIUS_KEY  = (import.meta as any).env?.VITE_HELIUS_API_KEY  ?? "86c96f41-2880-401c-a197-0e9f9f93ee5f";
const BIRDEYE_KEY = (import.meta as any).env?.VITE_BIRDEYE_API_KEY ?? "";
const HELIUS_RPC  = `https://mainnet.helius-rpc.com/?api-key=${HELIUS_KEY}`;
const DEX         = "https://api.dexscreener.com";
const BIRDEYE_API = "https://public-api.birdeye.so";

const SCAN_MS      = 45_000;   // full scan every 45 seconds
const PRICE_MS     = 12_000;   // live price refresh every 12 seconds
const MAX_AGE_MS   = 6 * 3_600_000; // only show tokens under 6 hours old
const BATCH        = 8;        // parallel on-chain calls per batch
const MIN_LIQ      = 500;      // drop tokens with under $500 liquidity
const MIN_TXNS     = 2;        // drop tokens with no transactions

// LP lock program addresses on Solana
const LP_LOCKS = new Set([
  "LocktDzaV1W2Bm9DeZeiyz4J9zs4fRqNiYqQyracRXw",
  "LockrWmn6K5twhz3y9w1dQERbmgSaRkfnTeTKbpofwE",
  "CVQwMRn6KBFY6E7KBrVqnuAuovbcLCHxWFB8vNdQEMW",
]);

// Search terms used to find new tokens on DexScreener
const TERMS = [
  "sol","pepe","cat","dog","moon","baby","trump","elon","doge","frog",
  "chad","pump","gem","inu","bonk","wif","meme","ai","agent","pnut",
  "goat","zeus","wojak","based","turbo","shib","floki","grok","degen",
  "ape","shark","penguin","bear","bull","jesus","satoshi","solana","jup",
  "mini","cope","rick","morty","santa","nakamoto","pyth","raydium","mog",
  "brett","toshi","andy","popcat","neiro","michi","sigma","gigachad",
  "harambe","kek","bozo","slerf","myro","wen","bome","tremp","mother",
];

// Spam detection — these exact names are filtered out of results
const SPAM_NAMES = new Set([
  "gem coin","gem","test","token","coin","solana","sol","unknown",
  "pump","mini","nft","dao","inu coin","test token",
]);

function isSpam(symbol: string, name: string): boolean {
  const s = symbol.toLowerCase().trim();
  const n = name.toLowerCase().trim();
  if (s === n)                              return true; // symbol same as name
  if (SPAM_NAMES.has(n))                   return true; // known spam name
  if (s.length <= 1)                        return true; // single character symbol
  if (n.includes("test") || n.includes("scam")) return true;
  return false;
}

// ─── TYPES ────────────────────────────────────────────────────────────────────
interface Socials  { twitter?: string; telegram?: string; website?: string }
interface MintInfo { mintAuth: boolean; freezeAuth: boolean; supply: string }
interface OHLCV    { t: number; o: number; h: number; l: number; c: number; v: number }
interface PricePt  { t: number; p: number }

interface LivePrice {
  price: number;
  chg5m: number; chg1h: number;
  vol5m: number; vol1h: number;
  buys5m: number; sells5m: number;
  updatedAt: number;
}

interface Token {
  // Identity
  id: string; symbol: string; name: string;
  mint: string; pair: string;
  createdAt: number;
  imageUrl: string; socials: Socials;
  dexUrl: string; solscanUrl: string; birdeyeUrl: string;
  // Market data (from scan — live updates come from livePrices map)
  price: number; mcap: number; liq: number;
  vol5m: number; vol1h: number; vol6h: number; vol24h: number;
  chg5m: number; chg1h: number; chg6h: number; chg24h: number;
  buys5m: number; sells5m: number; buys1h: number; sells1h: number;
  // Computed
  vlr: number;         // vol/liq ratio
  bsr: number;         // buy/sell ratio (1h)
  volVelocity: number; // vol5m as % of vol1h
  // On-chain
  mintInfo: MintInfo; holderConc: number; lpLocked: boolean;
  // Scores
  gemScore: number; rugScore: number; safetyScore: number;
  verdict: string;
  signals: string[]; warnings: string[]; rugFlags: string[]; safeFlags: string[];
  // Meta
  isNew?: boolean;
  scannedAt: number;
}

interface HistoryEntry {
  id: string; symbol: string; name: string; imageUrl: string;
  verdict: string; gemScore: number; rugScore: number;
  priceAt: number; mcapAt: number; timestamp: number;
  priceNow?: number; pctChange?: number;
}

// ─── LOCAL STORAGE ────────────────────────────────────────────────────────────
const LS = {
  get<T>(k: string, fb: T): T {
    try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : fb; }
    catch { return fb; }
  },
  set(k: string, v: unknown) {
    try { localStorage.setItem(k, JSON.stringify(v)); } catch {}
  },
};
const loadWatch     = (): Token[]        => LS.get<Token[]>("ss7_watch", []).filter(t => t?.id && t?.symbol);
const loadHistory   = (): HistoryEntry[] => LS.get<HistoryEntry[]>("ss7_hist", []).slice(0, 1000);
const loadBlacklist = (): Set<string>    => new Set(LS.get<string[]>("ss7_bl", []));
const loadDismissed = (): boolean        => LS.get<boolean>("ss7_disc", false);

// ─── NETWORK HELPERS ──────────────────────────────────────────────────────────
async function httpGet(url: string, headers?: Record<string, string>): Promise<any> {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(9000), headers });
    return r.ok ? r.json() : {};
  } catch { return {}; }
}

async function rpc(method: string, params: unknown[]): Promise<any> {
  try {
    const r = await fetch(HELIUS_RPC, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      signal: AbortSignal.timeout(9000),
    });
    return r.ok ? r.json() : {};
  } catch { return {}; }
}

async function withRetry<T>(fn: () => Promise<T>, attempts = 2): Promise<T> {
  try { return await fn(); }
  catch (e) {
    if (attempts <= 0) throw e;
    await new Promise(r => setTimeout(r, 800));
    return withRetry(fn, attempts - 1);
  }
}

function chunkArray<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

// ─── FORMATTERS ───────────────────────────────────────────────────────────────
function fmtUsd(n: number, dec = 1): string {
  if (!n || isNaN(n)) return "$0";
  if (n >= 1e9) return `$${(n / 1e9).toFixed(dec)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(dec)}M`;
  if (n >= 1e3) return `$${(n / 1e3).toFixed(dec)}K`;
  return `$${n.toFixed(0)}`;
}

function fmtPrice(p: number): string {
  if (!p || isNaN(p)) return "$0";
  if (p < 1e-7)  return `$${p.toExponential(2)}`;
  if (p < 0.001) return `$${p.toFixed(8)}`;
  if (p < 1)     return `$${p.toFixed(6)}`;
  return `$${p.toFixed(4)}`;
}

function fmtPct(v: number): string { return `${v > 0 ? "+" : ""}${v.toFixed(2)}%`; }

function fmtAgeLong(ms: number): string {
  if (!ms) return "—";
  const s = Math.floor((Date.now() - ms) / 1000);
  if (s < 60)   return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s`;
  return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
}

function pctColor(v: number): string { return v > 0 ? "#22d47b" : v < 0 ? "#f04f63" : "#4a6a7a"; }

function mcTier(mc: number): { label: string; color: string; bg: string } {
  if (mc < 50_000)    return { label: "NANO",  color: "#f05a28", bg: "#1a0a04" };
  if (mc < 500_000)   return { label: "MICRO", color: "#f0a528", bg: "#1a1004" };
  if (mc < 5_000_000) return { label: "SMALL", color: "#22d47b", bg: "#041a0c" };
  return { label: "MID+", color: "#28c4d4", bg: "#041418" };
}

function verdictStyle(v: string): { color: string; bg: string } {
  const MAP: Record<string, [string, string]> = {
    "STRONG BUY": ["#22d47b", "#041408"],
    "BUY":        ["#78d422", "#0c1404"],
    "WATCH":      ["#f0c428", "#141004"],
    "AVOID":      ["#f07828", "#140a04"],
    "RUG":        ["#f02844", "#140408"],
  };
  return { color: MAP[v]?.[0] ?? "#4a6a7a", bg: MAP[v]?.[1] ?? "#08101c" };
}

// ─── DATA FETCHERS ────────────────────────────────────────────────────────────

// Fetch all new Solana pairs from DexScreener across 60+ search terms in parallel
async function fetchPairs(): Promise<any[]> {
  const seen = new Map<string, any>();
  const add = (pairs: any[]) => pairs?.forEach(p => p?.pairAddress && seen.set(p.pairAddress, p));

  await Promise.all([
    httpGet(`${DEX}/latest/dex/tokens/solana`).then(d => add(d?.pairs ?? [])),
    ...chunkArray(TERMS, 6).map(group =>
      Promise.all(group.map(term =>
        httpGet(`${DEX}/latest/dex/search?q=${term}`)
          .then(d => add((d?.pairs ?? []).filter((p: any) => p?.chainId === "solana")))
      ))
    ),
  ]);

  const cutoff = Date.now() - MAX_AGE_MS;
  return [...seen.values()].filter(p => {
    if ((p.pairCreatedAt ?? 0) <= cutoff)          return false; // too old
    if ((p.liquidity?.usd ?? 0) < MIN_LIQ)         return false; // dead pool
    if (!p.baseToken?.address)                      return false; // no mint
    const sym  = p.baseToken?.symbol ?? "";
    const name = p.baseToken?.name ?? "";
    if (isSpam(sym, name))                          return false; // spam
    const txns = (p.txns?.h1?.buys ?? 0) + (p.txns?.h1?.sells ?? 0)
               + (p.txns?.m5?.buys ?? 0) + (p.txns?.m5?.sells ?? 0);
    if (txns < MIN_TXNS)                            return false; // no activity
    return true;
  }).sort((a, b) => (b.pairCreatedAt ?? 0) - (a.pairCreatedAt ?? 0));
}

// Refresh live prices for all visible tokens (runs every 12s)
async function fetchLivePrices(pairs: string[]): Promise<Record<string, LivePrice>> {
  if (!pairs.length) return {};
  const result: Record<string, LivePrice> = {};
  await Promise.all(chunkArray(pairs, 30).map(async chunk => {
    try {
      const d = await httpGet(`${DEX}/latest/dex/pairs/solana/${chunk.join(",")}`);
      const list: any[] = d?.pairs ?? (d?.pair ? [d.pair] : []);
      list.forEach((p: any) => {
        if (!p?.pairAddress) return;
        result[p.pairAddress] = {
          price:     parseFloat(p.priceUsd ?? 0),
          chg5m:     p.priceChange?.m5  ?? 0,
          chg1h:     p.priceChange?.h1  ?? 0,
          vol5m:     p.volume?.m5  ?? 0,
          vol1h:     p.volume?.h1  ?? 0,
          buys5m:    p.txns?.m5?.buys  ?? 0,
          sells5m:   p.txns?.m5?.sells ?? 0,
          updatedAt: Date.now(),
        };
      });
    } catch { /* silent */ }
  }));
  return result;
}

// Fetch Birdeye 5-minute OHLCV candles for the last 6 hours
async function fetchCandles(mint: string): Promise<OHLCV[]> {
  try {
    const now  = Math.floor(Date.now() / 1000);
    const from = now - 21_600;
    const headers: Record<string, string> = { "x-chain": "solana" };
    if (BIRDEYE_KEY) headers["X-API-KEY"] = BIRDEYE_KEY;
    const d = await httpGet(
      `${BIRDEYE_API}/defi/ohlcv?address=${mint}&type=5m&time_from=${from}&time_to=${now}`,
      headers,
    );
    return (d?.data?.items ?? []).map((c: any) => ({
      t: c.unixTime * 1000, o: c.open, h: c.high, l: c.low, c: c.close, v: c.volume ?? 0,
    }));
  } catch { return []; }
}

// Fallback line chart using price change percentages when Birdeye unavailable
async function fetchFallbackLine(pairAddr: string): Promise<PricePt[]> {
  const d     = await httpGet(`${DEX}/latest/dex/pairs/solana/${pairAddr}`);
  const p     = d?.pairs?.[0] ?? d?.pair ?? {};
  const price = parseFloat(p.priceUsd ?? 0);
  if (!price) return [];
  const now = Date.now();
  return [
    { t: now - 86_400_000, p: price / (1 + (p.priceChange?.h24 ?? 0) / 100) },
    { t: now - 21_600_000, p: price / (1 + (p.priceChange?.h6  ?? 0) / 100) },
    { t: now -  3_600_000, p: price / (1 + (p.priceChange?.h1  ?? 0) / 100) },
    { t: now -    300_000, p: price / (1 + (p.priceChange?.m5  ?? 0) / 100) },
    { t: now,              p: price },
  ].filter(x => x.p > 0);
}

// On-chain: mint authority, freeze authority, supply
async function fetchMintInfo(mint: string): Promise<MintInfo> {
  try {
    const r = await withRetry(() => rpc("getAccountInfo", [mint, { encoding: "jsonParsed" }]));
    const i = r?.result?.value?.data?.parsed?.info ?? {};
    return { mintAuth: !!i.mintAuthority, freezeAuth: !!i.freezeAuthority, supply: i.supply ?? "0" };
  } catch { return { mintAuth: false, freezeAuth: false, supply: "0" }; }
}

// On-chain: top 5 holder concentration %
async function fetchHolderConc(mint: string): Promise<number> {
  try {
    const r = await withRetry(() => rpc("getTokenLargestAccounts", [mint]));
    const holders: any[] = r?.result?.value ?? [];
    if (!holders.length) return 0;
    const total = holders.reduce((s, h) => s + parseFloat(h.uiAmount ?? 0), 0);
    if (!total) return 0;
    const top5  = holders.slice(0, 5).reduce((s, h) => s + parseFloat(h.uiAmount ?? 0), 0);
    return Math.round((top5 / total) * 100);
  } catch { return 0; }
}

// On-chain: check if LP is locked by a known lock program
async function checkLPLock(pairAddr: string): Promise<boolean> {
  try {
    const r = await rpc("getAccountInfo", [pairAddr, { encoding: "jsonParsed" }]);
    return LP_LOCKS.has(r?.result?.value?.owner ?? "");
  } catch { return false; }
}

// Parse raw DexScreener pair data into our Token shape
function parsePair(pair: any): Partial<Token> {
  const info  = pair.info ?? {};
  const token = pair.baseToken ?? {};
  const socials: Socials = {};
  (info.socials ?? []).forEach((s: any) => {
    if (s.type === "twitter")  socials.twitter  = s.url;
    if (s.type === "telegram") socials.telegram = s.url;
  });
  if ((info.websites ?? []).length) socials.website = info.websites[0].url;
  return {
    id:         pair.pairAddress,
    symbol:     token.symbol ?? "?",
    name:       token.name   ?? "Unknown",
    mint:       token.address ?? "",
    pair:       pair.pairAddress,
    createdAt:  pair.pairCreatedAt ?? 0,
    imageUrl:   info.imageUrl ?? "",
    socials,
    dexUrl:     pair.url ?? `https://dexscreener.com/solana/${pair.pairAddress}`,
    solscanUrl: `https://solscan.io/token/${token.address}`,
    birdeyeUrl: `https://birdeye.so/token/${token.address}?chain=solana`,
    price:      parseFloat(pair.priceUsd ?? 0),
    mcap:       pair.marketCap ?? 0,
    liq:        pair.liquidity?.usd ?? 0,
    vol5m:      pair.volume?.m5  ?? 0,
    vol1h:      pair.volume?.h1  ?? 0,
    vol6h:      pair.volume?.h6  ?? 0,
    vol24h:     pair.volume?.h24 ?? 0,
    chg5m:      pair.priceChange?.m5  ?? 0,
    chg1h:      pair.priceChange?.h1  ?? 0,
    chg6h:      pair.priceChange?.h6  ?? 0,
    chg24h:     pair.priceChange?.h24 ?? 0,
    buys5m:     pair.txns?.m5?.buys  ?? 0,
    sells5m:    pair.txns?.m5?.sells ?? 0,
    buys1h:     pair.txns?.h1?.buys  ?? 0,
    sells1h:    pair.txns?.h1?.sells ?? 0,
  };
}

// ─── SCORING ENGINE ───────────────────────────────────────────────────────────
//
//  DESIGN PHILOSOPHY:
//  • LP lock is a GEM BONUS (+2), NOT a rug penalty
//    → 99% of new Solana memecoins don't lock LP. Treating it as rug meant
//      every single coin scored as RUG, which is useless to a trader.
//  • Rug score is weighted at 0.6x in verdict formula
//    → Prevents a high-rug-score from dominating the verdict on genuine gems
//  • Verdict thresholds tuned for realistic output distribution:
//    ~5% STRONG BUY, ~15% BUY, ~50% WATCH, ~25% AVOID, ~5% RUG
//
function scoreToken(
  t: Partial<Token>,
  mintInfo: MintInfo,
  holderConc: number,
  lpLocked: boolean,
): Partial<Token> {

  // Pre-compute derived values
  const vlr         = t.liq! > 0 ? +(t.vol24h! / t.liq!).toFixed(2) : 0;
  const bsr         = t.sells1h! > 0 ? +(t.buys1h! / t.sells1h!).toFixed(2) : 99;
  const bsr5m       = t.sells5m! > 0 ? +(t.buys5m! / t.sells5m!).toFixed(2) : 99;
  const volVelocity = t.vol1h! > 0 ? Math.round((t.vol5m! / t.vol1h!) * 100) : 0;
  const volPace     = t.vol1h! > 0 ? (t.vol5m! / t.vol1h!) * 12 : 0; // 1.0 = average pace

  // ── GEM SCORE (0–10) — how promising is this token ──
  let gem = 0;
  const signals: string[] = [];
  const warnings: string[] = [];

  // Volume / Liquidity ratio — primary signal
  if      (vlr >= 20) { gem += 4; signals.push(`Vol/Liq ${vlr}x 🔥🔥`); }
  else if (vlr >= 10) { gem += 3; signals.push(`Vol/Liq ${vlr}x 🔥`); }
  else if (vlr >= 5)  { gem += 2; signals.push(`Vol/Liq ${vlr}x`); }
  else if (vlr >= 2)  { gem += 1; signals.push(`Vol/Liq ${vlr}x`); }
  else if (vlr > 0)   { warnings.push(`Weak vol/liq ${vlr}x`); }

  // Price momentum
  if      (t.chg5m! > 10 && t.chg1h! > 25) { gem += 3; signals.push(`+${t.chg5m}% 5m / +${t.chg1h}% 1h 🚀`); }
  else if (t.chg5m! > 4  && t.chg1h! > 10) { gem += 2; signals.push(`+${t.chg5m}% 5m / +${t.chg1h}% 1h`); }
  else if (t.chg1h! > 5)                    { gem += 1; signals.push(`+${t.chg1h}% 1h`); }
  else if (t.chg1h! < -25)                  { gem -= 2; warnings.push(`Dumping hard ${t.chg1h}% 1h`); }
  else if (t.chg1h! < -10)                  { gem -= 1; warnings.push(`Down ${t.chg1h}% 1h`); }

  // 1h buy/sell pressure
  if      (bsr >= 6)  { gem += 2; signals.push(`${bsr}x buyers vs sellers 🔥`); }
  else if (bsr >= 3)  { gem += 1; signals.push(`${bsr}x buy pressure`); }
  else if (bsr < 0.6) { gem -= 2; warnings.push(`Sellers dominating ${bsr}x`); }
  else if (bsr < 1)   { gem -= 1; warnings.push(`Slight sell pressure`); }

  // 5m buy pressure (immediate signal)
  if      (bsr5m >= 5 && t.buys5m! >= 8)  { gem += 1; signals.push(`${bsr5m}x buying RIGHT NOW`); }
  else if (bsr5m < 0.5 && t.sells5m! > 5) { gem -= 1; warnings.push(`Sell pressure RIGHT NOW`); }

  // Transaction count (1h)
  if      (t.buys1h! >= 200) { gem += 2; signals.push(`${t.buys1h} buys/hr 🔥`); }
  else if (t.buys1h! >= 50)  { gem += 1; signals.push(`${t.buys1h} buys/hr`); }
  else if (t.buys1h! < 5)    { warnings.push(`Very low activity: ${t.buys1h} buys/hr`); }

  // Volume velocity / acceleration
  if      (volPace >= 3)        { gem += 2; signals.push(`Volume ACCELERATING ${volVelocity}% in 5m 🔥`); }
  else if (volPace >= 1.5)      { gem += 1; signals.push(`Volume building ${volVelocity}% in 5m`); }
  else if (volPace < 0.5 && t.vol1h! > 0) { warnings.push(`Volume fading — only ${volVelocity}% in last 5m`); }

  // LP lock is a bonus (NOT a penalty — see design note above)
  if (lpLocked) { gem += 2; signals.push("LP locked 🔒 — dev cannot drain"); }

  // Liquidity depth bonus
  if      (t.liq! >= 100_000) signals.push(`Deep liq ${fmtUsd(t.liq!)}`);
  else if (t.liq! >= 30_000)  signals.push(`Good liq ${fmtUsd(t.liq!)}`);

  // ── RUG SCORE (0–10) — how dangerous is this token ──
  let rug = 0;
  const rugFlags:  string[] = [];
  const safeFlags: string[] = [];

  if (mintInfo.mintAuth)   { rug += 3; rugFlags.push("Mint NOT renounced ⚠️"); }
  else                     { safeFlags.push("Mint renounced ✓"); }

  if (mintInfo.freezeAuth) { rug += 2; rugFlags.push("Freeze authority active ⚠️"); }
  else                     { safeFlags.push("No freeze authority ✓"); }

  // LP lock: informational only in rug section
  if (lpLocked) safeFlags.push("LP locked ✓");
  else          safeFlags.push("LP not locked (normal for new tokens)");

  if      (t.liq! < 2_000)  { rug += 3; rugFlags.push(`Critical liq: only ${fmtUsd(t.liq!)}`); }
  else if (t.liq! < 8_000)  { rug += 2; rugFlags.push(`Low liq ${fmtUsd(t.liq!)}`); }
  else if (t.liq! < 25_000) { rug += 1; rugFlags.push(`Moderate liq ${fmtUsd(t.liq!)}`); }
  else                       { safeFlags.push(`Solid liq ${fmtUsd(t.liq!)} ✓`); }

  if      (holderConc > 85) { rug += 4; rugFlags.push(`Top 5 hold ${holderConc}% 🚨 DANGER`); }
  else if (holderConc > 65) { rug += 3; rugFlags.push(`Top 5 hold ${holderConc}% ⚠️`); }
  else if (holderConc > 45) { rug += 1; rugFlags.push(`Top 5 hold ${holderConc}%`); }
  else if (holderConc > 0)  { safeFlags.push(`Holder conc ${holderConc}% OK ✓`); }

  const ageMin = t.createdAt ? Math.floor((Date.now() - t.createdAt) / 60_000) : 0;
  if      (ageMin < 2)  { rug += 2; rugFlags.push(`Brand new: ${ageMin}m — extreme caution`); }
  else if (ageMin < 8)  { rug += 1; rugFlags.push(`Very new: ${ageMin}m old`); }
  else if (ageMin > 60) { safeFlags.push(`Survived ${ageMin}m ✓`); }

  if      (t.chg5m! < -30) { rug += 2; rugFlags.push(`Dumping ${t.chg5m}% in 5m 🚨`); }
  else if (t.chg5m! < -15) { rug += 1; rugFlags.push(`Sell pressure ${t.chg5m}% 5m`); }

  const gemScore    = Math.max(0, Math.min(10, gem));
  const rugScore    = Math.min(10, Math.max(0, rug));
  const safetyScore = Math.max(0, Math.min(10, 10 - rugScore + (lpLocked ? 1 : 0)));

  // Verdict — rugScore weighted at 0.6x to avoid over-penalising unlocked LP
  const net = gemScore - rugScore * 0.6;

  let verdict = "WATCH";
  if      (rugScore >= 8 || t.chg5m! < -40) verdict = "RUG";
  else if (net >= 7 && rugScore <= 5)        verdict = "STRONG BUY";
  else if (net >= 4 && rugScore <= 6)        verdict = "BUY";
  else if (net <= 0 || rugScore >= 7)        verdict = "AVOID";

  return {
    ...t, vlr, bsr, volVelocity,
    mintInfo, holderConc, lpLocked,
    gemScore, rugScore, safetyScore,
    verdict, signals, warnings, rugFlags, safeFlags,
  };
}

// ─── NOTIFICATIONS ────────────────────────────────────────────────────────────
async function requestNotifPermission(): Promise<boolean> {
  if (!("Notification" in window)) return false;
  if (Notification.permission === "granted") return true;
  return (await Notification.requestPermission()) === "granted";
}
function sendNotif(title: string, body: string, tag?: string) {
  if (Notification.permission !== "granted") return;
  try { new Notification(title, { body, tag, silent: false }); } catch {}
}

// ═══════════════════════════════════════════════════════════════════════════════
//  COMPONENTS
// ═══════════════════════════════════════════════════════════════════════════════

function Logo({ src, symbol, size = 28 }: { src?: string; symbol: string; size?: number }) {
  const [err, setErr] = useState(false);
  const COLORS = ["#1a3a6a","#1a5a4a","#5a3a1a","#3a1a5a","#5a1a3a","#1a4a4a"];
  const bg = COLORS[symbol.charCodeAt(0) % COLORS.length];
  if (src && !err) return (
    <img src={src} alt={symbol} width={size} height={size}
      onError={() => setErr(true)}
      style={{ borderRadius: "50%", objectFit: "cover", flexShrink: 0 }} />
  );
  return (
    <div style={{
      width: size, height: size, borderRadius: "50%", background: bg, flexShrink: 0,
      display: "flex", alignItems: "center", justifyContent: "center",
      fontSize: size * 0.38, fontWeight: 800, color: "#fff", letterSpacing: -0.5,
    }}>
      {symbol.slice(0, 2).toUpperCase()}
    </div>
  );
}

function Spark({ pts, w = 64, h = 26 }: { pts: number[]; w?: number; h?: number }) {
  if (pts.length < 2) return <div style={{ width: w, height: h }} />;
  const min = Math.min(...pts), max = Math.max(...pts), rng = max - min || 1;
  const pad = 2, iw = w - pad * 2, ih = h - pad * 2;
  const points = pts.map((p, i) =>
    `${pad + (i / (pts.length - 1)) * iw},${pad + ih - ((p - min) / rng) * ih}`
  ).join(" ");
  const up = pts[pts.length - 1] >= pts[0];
  return (
    <svg width={w} height={h} style={{ display: "block" }}>
      <polyline points={points} fill="none"
        stroke={up ? "#22d47b" : "#f04f63"} strokeWidth={1.5} strokeLinejoin="round" />
    </svg>
  );
}

// Live per-second age display with color-coded urgency
function AgeCell({ createdAt }: { createdAt: number }) {
  const [, bump] = useState(0);
  useEffect(() => {
    const iv = setInterval(() => bump(n => n + 1), 1000);
    return () => clearInterval(iv);
  }, []);
  if (!createdAt) return <span style={{ color: "#2a4a6a" }}>—</span>;
  const secs = Math.floor((Date.now() - createdAt) / 1000);
  const mins = Math.floor(secs / 60);
  const text = secs < 60 ? `${secs}s`
    : mins < 60 ? `${mins}m`
    : `${Math.floor(mins / 60)}h${mins % 60}m`;
  let color = "#2a6a8a", pulse = false, weight = 400;
  if      (mins < 5)  { color = "#f02844"; pulse = true;  weight = 700; }
  else if (mins < 15) { color = "#f07828"; weight = 700; }
  else if (mins < 30) { color = "#f0c428"; weight = 600; }
  return (
    <span style={{
      color, fontSize: 11, fontWeight: weight, display: "inline-block",
      animation: pulse ? "urgentPulse 0.8s ease-in-out infinite" : "none",
    }}>
      {text}
    </span>
  );
}

// Price/pct cell that flashes green/red when value changes
function LiveCell({ val, fmt }: { val: number; fmt: (v: number) => string }) {
  const [flash, setFlash] = useState<"up" | "dn" | null>(null);
  const prev = useRef(val);
  useEffect(() => {
    if (val !== prev.current && prev.current !== 0) {
      setFlash(val > prev.current ? "up" : "dn");
      setTimeout(() => setFlash(null), 800);
    }
    prev.current = val;
  }, [val]);
  const bg = flash === "up" ? "#22d47b22" : flash === "dn" ? "#f04f6322" : "transparent";
  return (
    <span style={{
      background: bg, borderRadius: 3, padding: "1px 3px",
      transition: "background 0.5s", color: pctColor(val), fontSize: 11, fontWeight: 600,
    }}>
      {fmt(val)}
    </span>
  );
}

// Volume velocity: shows 5m vol + % of 1h, color-coded by pace
function VolVelCell({ vol5m, vol1h }: { vol5m: number; vol1h: number }) {
  const pace = vol1h > 0 ? (vol5m / vol1h) * 12 : 0;
  const pct  = vol1h > 0 ? Math.round((vol5m / vol1h) * 100) : 0;
  let color = "#2a6a6a", accel = "";
  if      (pace >= 3)   { color = "#f02844"; accel = " 🔥"; }
  else if (pace >= 1.5) { color = "#f0a428"; accel = " ↑";  }
  else if (pace >= 0.8) { color = "#78d422"; }
  return (
    <div style={{ lineHeight: 1.2 }}>
      <div style={{ color, fontSize: 11, fontWeight: pace >= 1.5 ? 700 : 400 }}>
        {fmtUsd(vol5m)}{accel}
      </div>
      {vol1h > 0 && <div style={{ color: "#1a3a5a", fontSize: 9 }}>{pct}% of 1h</div>}
    </div>
  );
}

// Candlestick + line chart component with auto-refresh
function TokenChart({ token, candles, fallback }: { token: Token; candles: OHLCV[]; fallback: PricePt[] }) {
  const [liveCandles,  setLiveCandles]  = useState<OHLCV[]>(candles);
  const [liveFallback, setLiveFallback] = useState<PricePt[]>(fallback);
  const [loading,      setLoading]      = useState(false);

  useEffect(() => {
    if (!token?.mint) return;
    setLoading(true);
    fetchCandles(token.mint).then(c => {
      if (c.length) setLiveCandles(c);
      else fetchFallbackLine(token.pair).then(f => { if (f.length) setLiveFallback(f); });
      setLoading(false);
    });
    const iv = setInterval(() => {
      fetchCandles(token.mint).then(c => { if (c.length) setLiveCandles(c); });
    }, 30_000);
    return () => clearInterval(iv);
  }, [token?.mint]);

  const W = 380, H = 148, PL = 52, PB = 20, PT = 10;
  const iw = W - PL - 6, ih = H - PB - PT;

  const fmtP = (p: number) =>
    p < 1e-6  ? p.toExponential(1)
    : p < 0.001 ? p.toFixed(7)
    : p < 1     ? p.toFixed(5)
    : p.toFixed(3);

  if (loading && !liveCandles.length && !liveFallback.length) return (
    <div style={{
      height: H, display: "flex", alignItems: "center", justifyContent: "center",
      background: "#04080e", borderRadius: 8, color: "#1a3a5a", fontSize: 11, letterSpacing: 1,
    }}>
      LOADING CHART…
    </div>
  );

  if (liveCandles.length >= 3) {
    const allPrices = liveCandles.flatMap(c => [c.h, c.l]);
    const lo = Math.min(...allPrices), hi = Math.max(...allPrices), rng = hi - lo || 1;
    const toY = (p: number) => PT + ih - ((p - lo) / rng) * ih;
    const cw  = Math.max(2, Math.floor(iw / liveCandles.length) - 1);
    const toX = (i: number) => PL + (i / (liveCandles.length - 1)) * (iw - cw);
    const last = liveCandles[liveCandles.length - 1];
    const pct  = liveCandles.length > 1 ? ((last.c - liveCandles[0].o) / liveCandles[0].o * 100) : 0;
    return (
      <div style={{ background: "#04080e", borderRadius: 8, overflow: "hidden" }}>
        <div style={{ display: "flex", justifyContent: "space-between", padding: "7px 12px 3px" }}>
          <span style={{ color: "#1a3a5a", fontSize: 10, letterSpacing: 1 }}>5M CANDLES · BIRDEYE · AUTO 30s</span>
          <span style={{ color: pct >= 0 ? "#22d47b" : "#f04f63", fontWeight: 700, fontSize: 12 }}>
            {pct >= 0 ? "+" : ""}{pct.toFixed(2)}% (6H)
          </span>
        </div>
        <svg width={W} height={H}>
          {[0, 0.25, 0.5, 0.75, 1].map((r, i) => {
            const p = lo + r * rng, y = toY(p);
            return (
              <g key={i}>
                <line x1={PL} y1={y} x2={PL + iw} y2={y} stroke="#090f1a" strokeWidth={1} />
                <text x={PL - 4} y={y + 3} textAnchor="end" fill="#1a3050" fontSize={8}>${fmtP(p)}</text>
              </g>
            );
          })}
          {liveCandles.map((c, i) => {
            const x = toX(i), bull = c.c >= c.o, col = bull ? "#22d47b" : "#f04f63";
            const by = Math.min(toY(c.o), toY(c.c));
            const bh = Math.max(1.5, Math.abs(toY(c.o) - toY(c.c)));
            return (
              <g key={i}>
                <line x1={x + cw / 2} y1={toY(c.h)} x2={x + cw / 2} y2={toY(c.l)} stroke={col} strokeWidth={1} />
                <rect x={x} y={by} width={cw} height={bh} fill={col} opacity={0.85} rx={0.5} />
              </g>
            );
          })}
          <text x={PL} y={H - 4} fill="#1a3050" fontSize={8}>6H AGO</text>
          <text x={PL + iw} y={H - 4} textAnchor="end" fill="#1a3050" fontSize={8}>NOW</text>
        </svg>
      </div>
    );
  }

  if (liveFallback.length >= 2) {
    const ps  = liveFallback.map(f => f.p);
    const lo  = Math.min(...ps), hi = Math.max(...ps), rng = hi - lo || 1;
    const pts = liveFallback.map((f, i) =>
      `${PL + (i / (liveFallback.length - 1)) * iw},${PT + ih - ((f.p - lo) / rng) * ih}`
    ).join(" ");
    const up  = ps[ps.length - 1] >= ps[0];
    const pct = (ps[ps.length - 1] - ps[0]) / ps[0] * 100;
    const LABELS = liveFallback.length === 5 ? ["24H","6H","1H","5M","NOW"] : [];
    return (
      <div style={{ background: "#04080e", borderRadius: 8, overflow: "hidden" }}>
        <div style={{ display: "flex", justifyContent: "space-between", padding: "7px 12px 3px" }}>
          <span style={{ color: "#1a3a5a", fontSize: 10, letterSpacing: 1 }}>ESTIMATED LINE CHART</span>
          <span style={{ color: up ? "#22d47b" : "#f04f63", fontWeight: 700, fontSize: 12 }}>
            {up ? "+" : ""}{pct.toFixed(2)}%
          </span>
        </div>
        <svg width={W} height={H}>
          {[0, 0.5, 1].map((r, i) => {
            const p = lo + r * rng, y = PT + ih - r * ih;
            return (
              <g key={i}>
                <line x1={PL} y1={y} x2={PL + iw} y2={y} stroke="#090f1a" strokeWidth={1} />
                <text x={PL - 4} y={y + 3} textAnchor="end" fill="#1a3050" fontSize={8}>${fmtP(p)}</text>
              </g>
            );
          })}
          <polygon points={`${PL},${PT + ih} ${pts} ${PL + iw},${PT + ih}`}
            fill={up ? "#22d47b0a" : "#f04f630a"} />
          <polyline points={pts} fill="none"
            stroke={up ? "#22d47b" : "#f04f63"} strokeWidth={2} strokeLinejoin="round" />
          {liveFallback.map((f, i) => {
            const x = PL + (i / (liveFallback.length - 1)) * iw;
            const y = PT + ih - ((f.p - lo) / rng) * ih;
            return (
              <g key={i}>
                <circle cx={x} cy={y} r={i === liveFallback.length - 1 ? 4 : 2.5}
                  fill={up ? "#22d47b" : "#f04f63"} opacity={i === liveFallback.length - 1 ? 1 : 0.5} />
                {LABELS[i] && <text x={x} y={H - 4} textAnchor="middle" fill="#1a3050" fontSize={8}>{LABELS[i]}</text>}
              </g>
            );
          })}
        </svg>
      </div>
    );
  }

  return (
    <div style={{
      height: H, display: "flex", alignItems: "center", justifyContent: "center",
      background: "#04080e", borderRadius: 8, color: "#1a3a5a", fontSize: 11,
    }}>
      Chart data unavailable — add Birdeye API key for real charts
    </div>
  );
}

function CopyField({ label, value }: { label: string; value: string }) {
  const [done, setDone] = useState(false);
  return (
    <div style={{ marginBottom: 8 }}>
      <div style={{ color: "#1a4060", fontSize: 10, letterSpacing: 1, marginBottom: 4 }}>{label}</div>
      <div style={{
        display: "flex", gap: 6, background: "#020610", border: "1px solid #0a1a2e",
        borderRadius: 6, padding: "6px 8px",
      }}>
        <span style={{
          flex: 1, color: "#2a5a7a", fontSize: 10, fontFamily: "monospace",
          wordBreak: "break-all", lineHeight: 1.4,
        }}>{value}</span>
        <button
          onClick={() => {
            navigator.clipboard.writeText(value).catch(() => {});
            setDone(true);
            setTimeout(() => setDone(false), 1600);
          }}
          style={{
            background: done ? "#041408" : "#04101e",
            border: `1px solid ${done ? "#1a5a1a" : "#1a3050"}`,
            color: done ? "#22d47b" : "#2a7aaa",
            padding: "3px 10px", borderRadius: 4, cursor: "pointer",
            fontSize: 10, whiteSpace: "nowrap", flexShrink: 0,
          }}
        >
          {done ? "✓ Copied" : "Copy"}
        </button>
      </div>
    </div>
  );
}

function ScoreBar({ label, score, color, max = 10 }: { label: string; score: number; color: string; max?: number }) {
  return (
    <div style={{ flex: 1, background: "#04080e", border: "1px solid #0a1828", borderRadius: 8, padding: "10px 12px" }}>
      <div style={{ color: "#2a4a6a", fontSize: 10, letterSpacing: 1, marginBottom: 6 }}>{label}</div>
      <div style={{ color, fontSize: 26, fontWeight: 800, lineHeight: 1, fontVariantNumeric: "tabular-nums" }}>
        {score}<span style={{ fontSize: 12, color: "#1a3a5a", fontWeight: 400 }}>/{max}</span>
      </div>
      <div style={{ display: "flex", gap: 2, marginTop: 6 }}>
        {Array.from({ length: max }, (_, i) => (
          <div key={i} style={{
            flex: 1, height: 3, borderRadius: 2,
            background: i < score ? color : "#0a1828",
          }} />
        ))}
      </div>
    </div>
  );
}

function StatRow({ label, val, color, sub }: { label: string; val: any; color?: string; sub?: string }) {
  return (
    <div style={{
      display: "flex", justifyContent: "space-between", alignItems: "center",
      padding: "5px 0", borderBottom: "1px solid #04080e",
    }}>
      <span style={{ color: "#2a4a6a", fontSize: 11 }}>{label}</span>
      <div style={{ textAlign: "right" }}>
        <span style={{ color: color ?? "#7aaac0", fontSize: 11, fontWeight: 600 }}>{val}</span>
        {sub && <div style={{ color: "#1a3050", fontSize: 9 }}>{sub}</div>}
      </div>
    </div>
  );
}

function VerdictBadge({ verdict, large }: { verdict: string; large?: boolean }) {
  const { color, bg } = verdictStyle(verdict);
  const ICONS: Record<string, string> = {
    "STRONG BUY": "🚀", "BUY": "📈", "WATCH": "👀", "AVOID": "⚠️", "RUG": "💀",
  };
  return (
    <span style={{
      display: "inline-flex", alignItems: "center", gap: 5,
      background: bg, border: `1px solid ${color}55`, borderRadius: 6,
      padding: large ? "7px 16px" : "3px 9px",
      fontSize: large ? 14 : 11, fontWeight: 700, color, letterSpacing: 0.5,
    }}>
      {ICONS[verdict] ?? ""} {verdict}
    </span>
  );
}

function MCBadge({ mcap }: { mcap: number }) {
  const { label, color } = mcTier(mcap);
  return (
    <span style={{
      fontSize: 9, fontWeight: 700, color,
      background: color + "18", border: `1px solid ${color}44`,
      borderRadius: 3, padding: "1px 5px", letterSpacing: 0.5,
    }}>
      {label}
    </span>
  );
}

function SocialBar({ socials }: { socials: Socials }) {
  const items = [
    { url: socials.twitter,  icon: "𝕏", label: "Twitter",  color: "#1d9bf0" },
    { url: socials.telegram, icon: "✈", label: "Telegram", color: "#2aabee" },
    { url: socials.website,  icon: "🌐",label: "Website",  color: "#5a8aaa" },
  ].filter(i => i.url);

  if (!items.length) return (
    <div style={{
      display: "flex", alignItems: "center", gap: 6, padding: "7px 10px",
      background: "#140408", border: "1px solid #3a0a18",
      borderRadius: 6, marginBottom: 10, fontSize: 11,
    }}>
      <span style={{ color: "#f04f63" }}>⚠</span>
      <span style={{ color: "#7a3a4a" }}>No social links — verify contract carefully</span>
    </div>
  );
  return (
    <div style={{ display: "flex", gap: 6, marginBottom: 10, flexWrap: "wrap" }}>
      {items.map(({ url, icon, label, color }) => (
        <a key={label} href={url} target="_blank" rel="noreferrer"
          style={{
            display: "flex", alignItems: "center", gap: 5,
            background: "#04080e", border: `1px solid ${color}33`,
            color, borderRadius: 6, padding: "6px 12px",
            textDecoration: "none", fontSize: 11, fontWeight: 600,
          }}>
          <span style={{ fontSize: 13 }}>{icon}</span>{label}
        </a>
      ))}
    </div>
  );
}

function HotCard({ token, livePrice, rank, onClick }: {
  token: Token; livePrice?: LivePrice; rank: number; onClick: () => void;
}) {
  const price  = livePrice?.price || token.price;
  const chg5m  = livePrice?.chg5m  ?? token.chg5m;
  const chg1h  = livePrice?.chg1h  ?? token.chg1h;
  const vol5m  = livePrice?.vol5m  ?? token.vol5m;
  const vol1h  = livePrice?.vol1h  ?? token.vol1h;
  const pace   = vol1h > 0 ? (vol5m / vol1h) * 12 : 0;
  const { color } = verdictStyle(token.verdict);
  const RANK_COLORS = ["#f0c428", "#a8b8c8", "#c87a28"];

  return (
    <div onClick={onClick} style={{
      flex: 1, minWidth: 200, background: "#04080e",
      border: `1px solid ${color}44`, borderRadius: 10,
      padding: "12px 14px", cursor: "pointer",
      transition: "all 0.2s", position: "relative", overflow: "hidden",
    }}
      onMouseEnter={e => {
        (e.currentTarget as HTMLElement).style.border  = `1px solid ${color}99`;
        (e.currentTarget as HTMLElement).style.background = "#06101e";
      }}
      onMouseLeave={e => {
        (e.currentTarget as HTMLElement).style.border  = `1px solid ${color}44`;
        (e.currentTarget as HTMLElement).style.background = "#04080e";
      }}
    >
      <div style={{ position: "absolute", top: 8, right: 10, color: RANK_COLORS[rank], fontSize: 16, fontWeight: 800 }}>
        #{rank + 1}
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
        <Logo src={token.imageUrl} symbol={token.symbol} size={30} />
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <span style={{ color: "#c8dff0", fontWeight: 800, fontSize: 15 }}>{token.symbol}</span>
            <MCBadge mcap={token.mcap} />
          </div>
          <div style={{ color: "#2a4a6a", fontSize: 10 }}><AgeCell createdAt={token.createdAt} /> old</div>
        </div>
      </div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", marginBottom: 6 }}>
        <div>
          <div style={{ color: "#4a8aaa", fontSize: 10, marginBottom: 1 }}>PRICE</div>
          <div style={{ color: "#c8dff0", fontSize: 13, fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>
            {fmtPrice(price)}
          </div>
        </div>
        <div style={{ textAlign: "right" }}>
          <div style={{ color: pctColor(chg5m), fontSize: 14, fontWeight: 800 }}>{fmtPct(chg5m)}</div>
          <div style={{ color: "#2a4a6a", fontSize: 10 }}>5m</div>
        </div>
        <div style={{ textAlign: "right" }}>
          <div style={{ color: pctColor(chg1h), fontSize: 13, fontWeight: 700 }}>{fmtPct(chg1h)}</div>
          <div style={{ color: "#2a4a6a", fontSize: 10 }}>1h</div>
        </div>
      </div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
        <span style={{ color: "#1a3a5a", fontSize: 10 }}>VOL VELOCITY</span>
        <span style={{ color: pace >= 3 ? "#f02844" : pace >= 1.5 ? "#f0a428" : "#22d47b", fontSize: 10, fontWeight: 700 }}>
          {fmtUsd(vol5m)} {pace >= 3 ? "🔥🔥" : pace >= 1.5 ? "🔥" : ""}
        </span>
      </div>
      <div style={{ height: 3, background: "#0a1a2a", borderRadius: 2, overflow: "hidden" }}>
        <div style={{
          height: "100%", borderRadius: 2, transition: "width 0.5s",
          background: pace >= 3 ? "#f02844" : pace >= 1.5 ? "#f0a428" : "#22d47b",
          width: `${Math.min(100, pace / 5 * 100)}%`,
        }} />
      </div>
      <div style={{ marginTop: 8 }}>
        <VerdictBadge verdict={token.verdict} />
      </div>
    </div>
  );
}

function DetailPanel({ token, candles, fallback, livePrice, watched, onWatch, onBlacklist, onClose }: {
  token: Token; candles: OHLCV[]; fallback: PricePt[]; livePrice?: LivePrice;
  watched: boolean; onWatch: () => void; onBlacklist: () => void; onClose: () => void;
}) {
  const price   = livePrice?.price   || token.price;
  const chg5m   = livePrice?.chg5m   ?? token.chg5m;
  const chg1h   = livePrice?.chg1h   ?? token.chg1h;
  const vol5m   = livePrice?.vol5m   ?? token.vol5m;
  const vol1h   = livePrice?.vol1h   ?? token.vol1h;
  const buys5m  = livePrice?.buys5m  ?? token.buys5m;
  const sells5m = livePrice?.sells5m ?? token.sells5m;
  const volPace = vol1h > 0 ? (vol5m / vol1h) * 12 : 0;
  const volPct  = vol1h > 0 ? Math.round((vol5m / vol1h) * 100) : 0;

  const gemC  = token.gemScore >= 7 ? "#22d47b" : token.gemScore >= 5 ? "#78d422" : token.gemScore >= 3 ? "#f0c428" : "#f04f63";
  const rugC  = token.rugScore <= 2 ? "#22d47b" : token.rugScore <= 4 ? "#78d422" : token.rugScore <= 5 ? "#f0c428" : "#f04f63";
  const safC  = (token.safetyScore ?? 5) >= 7 ? "#22d47b" : (token.safetyScore ?? 5) >= 4 ? "#f0c428" : "#f04f63";

  return (
    <div style={{ height: "100%", overflowY: "auto", display: "flex", flexDirection: "column" }}>
      {/* Sticky header */}
      <div style={{
        position: "sticky", top: 0, zIndex: 10, background: "#04080e",
        borderBottom: "1px solid #0a1828", padding: "10px 14px",
        display: "flex", justifyContent: "space-between", alignItems: "center",
      }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <Logo src={token.imageUrl} symbol={token.symbol} size={34} />
          <div>
            <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
              <span style={{ color: "#c8dff0", fontWeight: 800, fontSize: 16 }}>{token.symbol}</span>
              <MCBadge mcap={token.mcap} />
              <VerdictBadge verdict={token.verdict} />
            </div>
            <div style={{ color: "#2a4a6a", fontSize: 11, marginTop: 2 }}>
              {token.name} · <AgeCell createdAt={token.createdAt} /> old
            </div>
          </div>
        </div>
        <div style={{ display: "flex", gap: 6 }}>
          <button onClick={onWatch} style={{
            background: "none", border: `1px solid ${watched ? "#f0c428" : "#1a3050"}`,
            borderRadius: 5, color: watched ? "#f0c428" : "#2a4a6a",
            padding: "4px 11px", cursor: "pointer", fontSize: 11,
          }}>
            {watched ? "★ Watching" : "☆ Watch"}
          </button>
          <button onClick={onBlacklist} title="Hide forever" style={{
            background: "none", border: "1px solid #2a1414",
            borderRadius: 5, color: "#4a2828", padding: "4px 8px", cursor: "pointer", fontSize: 11,
          }}>🚫</button>
          <button onClick={onClose} style={{
            background: "none", border: "none", color: "#2a4a6a",
            cursor: "pointer", fontSize: 18, lineHeight: 1,
          }}>✕</button>
        </div>
      </div>

      <div style={{ padding: "12px 14px", flex: 1 }}>
        {/* Live price banner */}
        <div style={{
          display: "flex", justifyContent: "space-between", alignItems: "center",
          background: "#04080e", border: "1px solid #0a1828",
          borderRadius: 8, padding: "10px 14px", marginBottom: 10,
        }}>
          <div>
            <div style={{ color: "#1a4060", fontSize: 9, letterSpacing: 1, marginBottom: 3 }}>
              LIVE PRICE · refreshes 12s
            </div>
            <div style={{ color: "#c8dff0", fontSize: 20, fontWeight: 800, fontVariantNumeric: "tabular-nums" }}>
              {fmtPrice(price)}
            </div>
          </div>
          <div style={{ display: "flex", gap: 16 }}>
            <div style={{ textAlign: "center" }}>
              <div style={{ color: pctColor(chg5m), fontSize: 16, fontWeight: 700 }}>{fmtPct(chg5m)}</div>
              <div style={{ color: "#1a3050", fontSize: 10 }}>5 MIN</div>
            </div>
            <div style={{ textAlign: "center" }}>
              <div style={{ color: pctColor(chg1h), fontSize: 16, fontWeight: 700 }}>{fmtPct(chg1h)}</div>
              <div style={{ color: "#1a3050", fontSize: 10 }}>1 HOUR</div>
            </div>
          </div>
        </div>

        <TokenChart token={token} candles={candles} fallback={fallback} />

        {/* Trade buttons */}
        <div style={{ display: "flex", gap: 6, margin: "10px 0" }}>
          {[
            { label: "👻 Phantom", url: `https://phantom.app/ul/browse/https://jup.ag/swap/SOL-${token.mint}`, grad: "#9980e8,#6b42c0" },
            { label: "⚡ Jupiter",  url: `https://jup.ag/swap/SOL-${token.mint}`,                              grad: "#16a34a,#0d6e30" },
            { label: "🦅 Birdeye", url: token.birdeyeUrl,                                                     grad: "#0c6a8a,#084a6a" },
            { label: "🔍 Solscan", url: token.solscanUrl,                                                     grad: "#1a3a6a,#0a2a4a" },
          ].map(({ label, url, grad }) => (
            <button key={label} onClick={() => window.open(url, "_blank")} style={{
              flex: 1, background: `linear-gradient(135deg,${grad})`, border: "none",
              color: "#fff", padding: "8px 0", borderRadius: 7,
              cursor: "pointer", fontWeight: 700, fontSize: 11,
            }}>
              {label}
            </button>
          ))}
        </div>

        <SocialBar socials={token.socials} />
        <CopyField label="CONTRACT ADDRESS (CA)" value={token.mint} />
        <CopyField label="PAIR ADDRESS"           value={token.pair} />

        {/* Score bars */}
        <div style={{ display: "flex", gap: 8, margin: "12px 0 10px" }}>
          <ScoreBar label="💎 GEM"      score={token.gemScore}         color={gemC} />
          <ScoreBar label="💀 RUG RISK" score={token.rugScore}         color={rugC} />
          <ScoreBar label="🛡 SAFETY"   score={token.safetyScore ?? 5} color={safC} />
        </div>

        {/* LP lock card */}
        <div style={{
          display: "flex", gap: 10, alignItems: "center", padding: "10px 12px",
          borderRadius: 8, marginBottom: 12,
          background: token.lpLocked ? "#041408" : "#0a0808",
          border: `1px solid ${token.lpLocked ? "#1a4a1a" : "#2a1a1a"}`,
        }}>
          <span style={{ fontSize: 20 }}>{token.lpLocked ? "🔒" : "🔓"}</span>
          <div>
            <div style={{ color: token.lpLocked ? "#22d47b" : "#7a5a3a", fontWeight: 700, fontSize: 12 }}>
              {token.lpLocked ? "LP Locked" : "LP Not Locked (normal for new tokens)"}
            </div>
            <div style={{ color: "#2a4a6a", fontSize: 10, marginTop: 2 }}>
              {token.lpLocked
                ? "Dev cannot remove liquidity"
                : "Most new memecoins don't lock LP — check other signals"}
            </div>
          </div>
        </div>

        <div style={{ color: "#1a3a5a", fontSize: 10, letterSpacing: 1, margin: "10px 0 6px" }}>MARKET DATA</div>
        <StatRow label="Price"       val={fmtPrice(price)} />
        <StatRow label="Market Cap"  val={fmtUsd(token.mcap)} />
        <StatRow label="Liquidity"   val={fmtUsd(token.liq)}
          color={token.liq > 50_000 ? "#22d47b" : token.liq > 10_000 ? "#f0c428" : "#f04f63"} />
        <StatRow label="Age"         val={fmtAgeLong(token.createdAt)} color="#2a7aaa" />
        <StatRow label="Holder Conc" val={`Top 5: ${token.holderConc}%`}
          color={token.holderConc > 60 ? "#f04f63" : "#22d47b"} />

        <div style={{ color: "#1a3a5a", fontSize: 10, letterSpacing: 1, margin: "10px 0 6px" }}>PRICE CHANGES</div>
        <StatRow label="5 min"    val={fmtPct(chg5m)}        color={pctColor(chg5m)} />
        <StatRow label="1 hour"   val={fmtPct(chg1h)}        color={pctColor(chg1h)} />
        <StatRow label="6 hours"  val={fmtPct(token.chg6h)}  color={pctColor(token.chg6h)} />
        <StatRow label="24 hours" val={fmtPct(token.chg24h)} color={pctColor(token.chg24h)} />

        <div style={{ color: "#1a3a5a", fontSize: 10, letterSpacing: 1, margin: "10px 0 6px" }}>TRADING ACTIVITY</div>
        <StatRow label="Volume 1h"    val={fmtUsd(vol1h)} />
        <StatRow label="Volume 5m"    val={fmtUsd(vol5m)} sub="last 5 minutes" />
        <StatRow label="Vol Velocity" val={`${volPct}% of 1h in 5m`}
          color={volPace >= 3 ? "#f02844" : volPace >= 1.5 ? "#f0a428" : volPace >= 0.8 ? "#78d422" : "#4a6a7a"}
          sub={volPace >= 3 ? "🔥 ACCELERATING" : volPace >= 1.5 ? "↑ Building" : "Normal pace"} />
        <StatRow label="Volume 24h"   val={fmtUsd(token.vol24h)} />
        <StatRow label="Vol/Liq"      val={`${token.vlr}x`} color={token.vlr >= 5 ? "#22d47b" : "#4a6a7a"} />
        <StatRow label="Buys 1h"      val={token.buys1h}    color="#22d47b" />
        <StatRow label="Sells 1h"     val={token.sells1h}   color="#f04f63" />
        <StatRow label="Buy/Sell 1h"  val={`${token.bsr}x`}
          color={token.bsr >= 2 ? "#22d47b" : token.bsr < 1 ? "#f04f63" : "#f0c428"} />
        <StatRow label="Buys 5m"      val={buys5m}  color="#22d47b" />
        <StatRow label="Sells 5m"     val={sells5m} color="#f04f63" />

        {token.safeFlags.length > 0 && (
          <>
            <div style={{ color: "#1a3a5a", fontSize: 10, letterSpacing: 1, margin: "10px 0 6px" }}>SAFETY ✓</div>
            {token.safeFlags.map((s, i) => (
              <div key={i} style={{ color: "#22d47b", fontSize: 11, padding: "2px 0" }}>✓ {s}</div>
            ))}
          </>
        )}
        {token.rugFlags.length > 0 && (
          <>
            <div style={{ color: "#5a1a1a", fontSize: 10, letterSpacing: 1, margin: "10px 0 6px" }}>RUG FLAGS</div>
            {token.rugFlags.map((s, i) => (
              <div key={i} style={{ color: "#f04f63", fontSize: 11, padding: "2px 0" }}>⚠ {s}</div>
            ))}
          </>
        )}
        {token.signals.length > 0 && (
          <>
            <div style={{ color: "#1a3a5a", fontSize: 10, letterSpacing: 1, margin: "10px 0 6px" }}>GEM SIGNALS</div>
            {token.signals.map((s, i) => (
              <div key={i} style={{ color: "#78d422", fontSize: 11, padding: "2px 0" }}>+ {s}</div>
            ))}
          </>
        )}
        {token.warnings.length > 0 && (
          <>
            <div style={{ color: "#4a3a1a", fontSize: 10, letterSpacing: 1, margin: "10px 0 6px" }}>WARNINGS</div>
            {token.warnings.map((w, i) => (
              <div key={i} style={{ color: "#f0a428", fontSize: 11, padding: "2px 0" }}>! {w}</div>
            ))}
          </>
        )}

        <div style={{ color: "#1a3050", fontSize: 10, marginTop: 14, lineHeight: 1.6 }}>
          ⚠️ Not financial advice. Memecoins carry extreme risk of total loss.
          Always verify contracts on Solscan before trading.
        </div>
      </div>
    </div>
  );
}

function HistoryPanel({ history, onClear }: { history: HistoryEntry[]; onClear: () => void }) {
  const buyCalls = history.filter(h => ["STRONG BUY","BUY"].includes(h.verdict) && h.pctChange !== undefined);
  const wins     = buyCalls.filter(h => (h.pctChange ?? 0) > 0).length;
  const winRate  = buyCalls.length ? Math.round((wins / buyCalls.length) * 100) : null;

  return (
    <div style={{ height: "100%", display: "flex", flexDirection: "column" }}>
      <div style={{
        padding: "12px 16px", borderBottom: "1px solid #0a1828",
        display: "flex", justifyContent: "space-between", alignItems: "flex-start",
      }}>
        <div>
          <div style={{ color: "#c8dff0", fontWeight: 700, fontSize: 14 }}>📜 Verdict History</div>
          <div style={{ color: "#2a4a6a", fontSize: 11, marginTop: 4 }}>
            {history.length} records
            {winRate !== null && (
              <span style={{ color: "#22d47b", marginLeft: 12 }}>BUY Win Rate: {winRate}%</span>
            )}
          </div>
        </div>
        <button onClick={onClear} style={{
          background: "#100408", border: "1px solid #3a1020", color: "#7a3a4a",
          padding: "5px 12px", borderRadius: 5, cursor: "pointer", fontSize: 11,
        }}>Clear</button>
      </div>
      {history.length === 0 ? (
        <div style={{
          flex: 1, display: "flex", flexDirection: "column", alignItems: "center",
          justifyContent: "center", gap: 10, color: "#1a3a5a",
        }}>
          <div style={{ fontSize: 36 }}>📭</div>
          <div style={{ fontSize: 12 }}>Verdicts appear here as coins are scanned</div>
        </div>
      ) : (
        <>
          <div style={{
            display: "grid", gridTemplateColumns: "30px 1fr 90px 48px 48px 70px 70px",
            padding: "5px 14px", background: "#030810", borderBottom: "1px solid #0a1828",
            color: "#1a3050", fontSize: 10, letterSpacing: 0.5,
          }}>
            <span /><span>TOKEN</span><span>VERDICT</span>
            <span>GEM</span><span>RUG</span><span>PRICE</span><span>P&L</span>
          </div>
          <div style={{ flex: 1, overflowY: "auto" }}>
            {history.map((h, i) => {
              const { color } = verdictStyle(h.verdict);
              const pc = h.pctChange;
              return (
                <div key={i} style={{
                  display: "grid", gridTemplateColumns: "30px 1fr 90px 48px 48px 70px 70px",
                  padding: "6px 14px", borderBottom: "1px solid #04080e",
                  background: i % 2 === 0 ? "transparent" : "#03070d",
                }}>
                  <Logo src={h.imageUrl} symbol={h.symbol} size={22} />
                  <div style={{ alignSelf: "center" }}>
                    <div style={{ color: "#a8cce0", fontWeight: 700, fontSize: 12 }}>{h.symbol}</div>
                    <div style={{ color: "#1a3050", fontSize: 9 }}>
                      {new Date(h.timestamp).toLocaleTimeString()}
                    </div>
                  </div>
                  <span style={{ color, fontSize: 10, fontWeight: 700, alignSelf: "center" }}>{h.verdict}</span>
                  <span style={{ color: "#22d47b", alignSelf: "center", fontSize: 11 }}>{h.gemScore}/10</span>
                  <span style={{ color: "#f04f63", alignSelf: "center", fontSize: 11 }}>{h.rugScore}/10</span>
                  <span style={{ color: "#2a6a8a", alignSelf: "center", fontSize: 10 }}>{fmtPrice(h.priceAt)}</span>
                  <span style={{
                    color: pc !== undefined ? pctColor(pc) : "#2a4a6a",
                    alignSelf: "center", fontSize: 11, fontWeight: 600,
                  }}>
                    {pc !== undefined ? fmtPct(pc) : "—"}
                  </span>
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}

// ─── MC TIER CONFIG ───────────────────────────────────────────────────────────
const MC_TIERS = [
  { label: "ALL",   min: 0,           max: Infinity,   color: "#3a7aaa" },
  { label: "NANO",  min: 0,           max: 50_000,     color: "#f05a28" },
  { label: "MICRO", min: 50_000,      max: 500_000,    color: "#f0a528" },
  { label: "SMALL", min: 500_000,     max: 5_000_000,  color: "#22d47b" },
  { label: "MID+",  min: 5_000_000,   max: Infinity,   color: "#28c4d4" },
];

// ─── MAIN APP ─────────────────────────────────────────────────────────────────
export default function App() {
  const [tokens,     setTokens]     = useState<Token[]>([]);
  const [watchlist,  setWatchlist]  = useState<Token[]>(loadWatch);
  const [history,    setHistory]    = useState<HistoryEntry[]>(loadHistory);
  const [blacklist,  setBlacklist]  = useState<Set<string>>(loadBlacklist);
  const [selected,   setSelected]   = useState<Token | null>(null);
  const [tab,        setTab]        = useState<"scanner" | "watchlist" | "history">("scanner");
  const [vFilter,    setVFilter]    = useState("ALL");
  const [mcFilter,   setMcFilter]   = useState("ALL");
  const [sortBy,     setSortBy]     = useState("NEWEST");
  const [scanning,   setScanning]   = useState(false);
  const [countdown,  setCountdown]  = useState(45);
  const [scanCount,  setScanCount]  = useState(0);
  const [lastScan,   setLastScan]   = useState("");
  const [log,        setLog]        = useState<{ msg: string; type: string; t: string }[]>([]);
  const [notifOk,    setNotifOk]    = useState(Notification.permission === "granted");
  const [disclaimer, setDisclaimer] = useState(!loadDismissed());
  const [candleMap,  setCandleMap]  = useState<Record<string, OHLCV[]>>({});
  const [fallbackMap,setFallbackMap]= useState<Record<string, PricePt[]>>({});
  const [livePrices, setLivePrices] = useState<Record<string, LivePrice>>({});
  const [newIds,     setNewIds]     = useState<Set<string>>(new Set());
  const [tick,       setTick]       = useState(0);

  const seenPairs = useRef(new Set<string>());
  const scanRef   = useRef<ReturnType<typeof setInterval> | null>(null);
  const cdRef     = useRef<ReturnType<typeof setInterval> | null>(null);
  const ageRef    = useRef<ReturnType<typeof setInterval> | null>(null);
  const priceRef  = useRef<ReturnType<typeof setInterval> | null>(null);

  // Persist to localStorage
  useEffect(() => { LS.set("ss7_watch", watchlist); }, [watchlist]);
  useEffect(() => { LS.set("ss7_hist",  history);   }, [history]);
  useEffect(() => { LS.set("ss7_bl",    [...blacklist]); }, [blacklist]);

  // Tick every 5s — drives age display and stale token pruning
  useEffect(() => {
    ageRef.current = setInterval(() => setTick(n => n + 1), 5000);
    return () => clearInterval(ageRef.current!);
  }, []);

  // Prune tokens older than MAX_AGE_MS on every tick
  useEffect(() => {
    const cutoff = Date.now() - MAX_AGE_MS;
    setTokens(prev => prev.filter(t => t.createdAt > cutoff));
  }, [tick]);

  // Live price refresh every 12 seconds
  useEffect(() => {
    const refresh = async () => {
      const pairs = tokens.map(t => t.pair).filter(Boolean);
      if (!pairs.length) return;
      const fresh = await fetchLivePrices(pairs);
      if (Object.keys(fresh).length) setLivePrices(prev => ({ ...prev, ...fresh }));
    };
    priceRef.current = setInterval(refresh, PRICE_MS);
    return () => clearInterval(priceRef.current!);
  }, [tokens]);

  // Clear "NEW" badge flash after 4 seconds
  useEffect(() => {
    if (!newIds.size) return;
    const t = setTimeout(() => setNewIds(new Set()), 4000);
    return () => clearTimeout(t);
  }, [newIds]);

  const addLog = (msg: string, type = "info") =>
    setLog(prev => [{ msg, type, t: new Date().toLocaleTimeString() }, ...prev].slice(0, 80));

  const runScan = useCallback(async () => {
    if (scanning) return;
    setScanning(true);
    setCountdown(45);
    addLog("🔍 Fetching live Solana pairs…", "info");

    try {
      const pairs = await fetchPairs();
      addLog(`📦 ${pairs.length} quality pairs found (under 6h old)`, "success");

      const bl       = loadBlacklist();
      const newPairs = pairs.filter(p => !seenPairs.current.has(p.pairAddress) && !bl.has(p.pairAddress));
      addLog(`✨ ${newPairs.length} new pairs to analyze`, "info");

      const results: Token[] = [];
      const batch    = newPairs.slice(0, 40);
      const freshIds = new Set<string>();

      for (let i = 0; i < batch.length; i += BATCH) {
        const chunk = batch.slice(i, i + BATCH);
        const chunkResults = await Promise.all(chunk.map(async (pair): Promise<Token | null> => {
          const base = parsePair(pair);
          if (!base.mint) return null;

          const [mintInfo, holderConc, lpLocked, candles, fallback] = await Promise.all([
            fetchMintInfo(base.mint!),
            fetchHolderConc(base.mint!),
            checkLPLock(base.pair!),
            fetchCandles(base.mint!),
            fetchFallbackLine(base.pair!),
          ]);

          if (candles.length)  setCandleMap(prev => ({ ...prev, [pair.pairAddress]: candles }));
          if (fallback.length) setFallbackMap(prev => ({ ...prev, [pair.pairAddress]: fallback }));

          const scored     = scoreToken(base, mintInfo, holderConc, lpLocked) as Token;
          scored.scannedAt = Date.now();
          scored.isNew     = true;
          freshIds.add(scored.id);

          // Record in history
          setHistory(prev => {
            const rec: HistoryEntry = {
              id: scored.id, symbol: scored.symbol, name: scored.name,
              imageUrl: scored.imageUrl, verdict: scored.verdict,
              gemScore: scored.gemScore, rugScore: scored.rugScore,
              priceAt: scored.price, mcapAt: scored.mcap, timestamp: Date.now(),
            };
            const next = [rec, ...prev.filter(h => h.id !== scored.id)].slice(0, 1000);
            LS.set("ss7_hist", next);
            return next;
          });

          // Push notifications
          if (notifOk && (scored.verdict === "STRONG BUY" || scored.verdict === "BUY")) {
            sendNotif(
              `${scored.verdict === "STRONG BUY" ? "🚀" : "📈"} ${scored.verdict}: $${scored.symbol}`,
              `Gem ${scored.gemScore}/10 · Rug ${scored.rugScore}/10 · ${fmtUsd(scored.mcap)} MC`,
              scored.id,
            );
          }
          return scored;
        }));

        const valid = chunkResults.filter(Boolean) as Token[];
        results.push(...valid);
        chunk.forEach(p => seenPairs.current.add(p.pairAddress));
      }

      // Prune seen set to avoid unbounded growth
      if (seenPairs.current.size > 2000)
        seenPairs.current = new Set([...seenPairs.current].slice(-1500));

      // Merge into token list, prune stale, sort newest first
      setTokens(prev => {
        const map = new Map(prev.map(t => [t.id, t]));
        results.forEach(t => map.set(t.id, t));
        const cutoff = Date.now() - MAX_AGE_MS;
        return [...map.values()]
          .filter(t => t.createdAt > cutoff)
          .sort((a, b) => b.createdAt - a.createdAt)
          .slice(0, 500);
      });

      // Flash new token badges
      if (freshIds.size) setNewIds(freshIds);

      // Update history P&L for re-scanned tokens
      setHistory(prev => prev.map(h => {
        const live = results.find(t => t.id === h.id);
        if (live && h.priceAt > 0)
          return { ...h, priceNow: live.price, pctChange: +((live.price - h.priceAt) / h.priceAt * 100).toFixed(2) };
        return h;
      }));

      // Notify watched coins pumping
      if (notifOk) {
        watchlist.forEach(w => {
          const live = results.find(t => t.id === w.id);
          if (live && live.chg5m > 25)
            sendNotif(`🔥 ${live.symbol} PUMPING`, `+${live.chg5m.toFixed(1)}% in 5m`, live.id + "_pump");
        });
      }

      setScanCount(n => n + 1);
      setLastScan(new Date().toLocaleTimeString());
      addLog(`✅ Scan complete — ${results.length} new coins analyzed`, "success");
    } catch (e: any) {
      addLog(`❌ Scan error: ${e?.message ?? "unknown"}`, "error");
    }

    setScanning(false);
  }, [scanning, notifOk, watchlist]);

  // Auto-scan every 45s
  useEffect(() => { runScan(); }, []);
  useEffect(() => {
    scanRef.current = setInterval(runScan, SCAN_MS);
    return () => clearInterval(scanRef.current!);
  }, [runScan]);

  // Countdown timer
  useEffect(() => {
    cdRef.current = setInterval(() => setCountdown(n => Math.max(0, n - 1)), 1000);
    return () => clearInterval(cdRef.current!);
  }, []);
  useEffect(() => { if (scanning) setCountdown(45); }, [scanning]);

  const toggleWatch = (t: Token) =>
    setWatchlist(prev => prev.find(w => w.id === t.id) ? prev.filter(w => w.id !== t.id) : [...prev, t]);
  const isWatched = (id: string) => watchlist.some(w => w.id === id);
  const blacklistToken = (t: Token) => {
    setBlacklist(prev => new Set([...prev, t.id]));
    setTokens(prev => prev.filter(x => x.id !== t.id));
    if (selected?.id === t.id) setSelected(null);
    addLog(`🚫 ${t.symbol} hidden`, "info");
  };
  const enableNotif = async () => {
    const ok = await requestNotifPermission();
    setNotifOk(ok);
    addLog(ok ? "🔔 Notifications enabled" : "❌ Notifications blocked", ok ? "success" : "error");
  };

  // Session stats
  const stats = useMemo(() => ({
    total:     tokens.length,
    strongBuy: tokens.filter(t => t.verdict === "STRONG BUY").length,
    buy:       tokens.filter(t => t.verdict === "BUY").length,
    watch:     tokens.filter(t => t.verdict === "WATCH").length,
    avoid:     tokens.filter(t => ["AVOID","RUG"].includes(t.verdict)).length,
    gem5:      tokens.filter(t => t.gemScore >= 5).length,
    locked:    tokens.filter(t => t.lpLocked).length,
  }), [tokens]);

  // Filtered + sorted display list
  const sourceList = tab === "watchlist" ? watchlist : tokens;
  const displayed  = useMemo(() => {
    let list = sourceList
      .filter(t => {
        if (vFilter === "STRONG BUY") return t.verdict === "STRONG BUY";
        if (vFilter === "BUY")        return t.verdict === "BUY";
        if (vFilter === "WATCH")      return t.verdict === "WATCH";
        if (vFilter === "AVOID")      return ["AVOID","RUG"].includes(t.verdict);
        if (vFilter === "GEM5")       return t.gemScore >= 5;
        return true;
      })
      .filter(t => {
        if (mcFilter === "ALL") return true;
        const tier = MC_TIERS.find(m => m.label === mcFilter);
        if (!tier) return true;
        return t.mcap >= tier.min && t.mcap < tier.max;
      });

    list.sort((a, b) => {
      if (sortBy === "NEWEST")  return b.createdAt - a.createdAt;
      if (sortBy === "VOLUME")  return (livePrices[b.pair]?.vol1h ?? b.vol1h) - (livePrices[a.pair]?.vol1h ?? a.vol1h);
      if (sortBy === "GEM")     return b.gemScore - a.gemScore;
      if (sortBy === "SAFE")    return a.rugScore - b.rugScore;
      if (sortBy === "MCAP")    return b.mcap - a.mcap;
      if (sortBy === "VEL") {
        const va = (livePrices[a.pair]?.vol5m ?? a.vol5m) / (livePrices[a.pair]?.vol1h || a.vol1h || 1);
        const vb = (livePrices[b.pair]?.vol5m ?? b.vol5m) / (livePrices[b.pair]?.vol1h || b.vol1h || 1);
        return vb - va;
      }
      // PROMISE: weighted score
      return (b.gemScore - b.rugScore * 0.6) - (a.gemScore - a.rugScore * 0.6);
    });
    return list;
  }, [sourceList, vFilter, mcFilter, sortBy, tick, livePrices]);

  // HOT RIGHT NOW — top 3 tokens by momentum, must have real volume
  const hotTokens = useMemo(() => {
    return [...tokens]
      .filter(t => {
        const v1h = livePrices[t.pair]?.vol1h ?? t.vol1h;
        const v5m = livePrices[t.pair]?.vol5m ?? t.vol5m;
        return t.gemScore >= 2 && (v1h > 100 || v5m > 50);
      })
      .sort((a, b) => {
        const lA = livePrices[a.pair], lB = livePrices[b.pair];
        const c5mA = lA?.chg5m ?? a.chg5m, c5mB = lB?.chg5m ?? b.chg5m;
        const v1hA = lA?.vol1h ?? a.vol1h, v1hB = lB?.vol1h ?? b.vol1h;
        const sA = c5mA * 2 + a.gemScore * 3 - a.rugScore + Math.log10(v1hA + 1) * 2;
        const sB = c5mB * 2 + b.gemScore * 3 - b.rugScore + Math.log10(v1hB + 1) * 2;
        return sB - sA;
      })
      .slice(0, 3);
  }, [tokens, livePrices]);

  // Sparkline data — merges candle/fallback with live price as final point
  const getSparkPts = (t: Token): number[] => {
    const live = livePrices[t.pair];
    const c    = candleMap[t.pair];
    if (c?.length) {
      const pts = c.map(x => x.c);
      if (live?.price) pts.push(live.price);
      return pts;
    }
    const f = fallbackMap[t.pair];
    if (f?.length) {
      const pts = f.map(x => x.p);
      if (live?.price) pts.push(live.price);
      return pts;
    }
    return [];
  };

  // ── RENDER ────────────────────────────────────────────────────────────────
  return (
    <div style={{
      height: "100vh", display: "flex", flexDirection: "column",
      background: "#030810", color: "#a8c8e0",
      fontFamily: "'JetBrains Mono','Fira Code','Courier New',monospace",
      fontSize: 13, overflow: "hidden",
    }}>

      {/* ── DISCLAIMER MODAL ── */}
      {disclaimer && (
        <div style={{
          position: "fixed", inset: 0, background: "#000000e8", zIndex: 9999,
          display: "flex", alignItems: "center", justifyContent: "center", padding: 20,
        }}>
          <div style={{
            background: "#04080e", border: "1px solid #1a3a5a", borderRadius: 12,
            padding: 32, maxWidth: 460, width: "100%", boxShadow: "0 0 80px #001a5a22",
          }}>
            <div style={{ fontSize: 28, marginBottom: 12 }}>⚠️</div>
            <div style={{ color: "#c8dff0", fontWeight: 800, fontSize: 17, marginBottom: 12 }}>Risk Disclaimer</div>
            <p style={{ color: "#4a7a9a", lineHeight: 1.8, fontSize: 13, margin: "0 0 12px" }}>
              SOLSCANNER is a <strong style={{ color: "#c8dff0" }}>data research tool only</strong>.
              It does not constitute financial advice of any kind.
            </p>
            <p style={{ color: "#4a7a9a", lineHeight: 1.8, fontSize: 13, margin: "0 0 20px" }}>
              Memecoins are <strong style={{ color: "#f04f63" }}>extremely high risk</strong>.
              You can lose 100% of your capital. All scores and verdicts are algorithmic — not human analysis.
              Always DYOR.
            </p>
            <div style={{ display: "flex", gap: 10 }}>
              <button
                onClick={() => { LS.set("ss7_disc", true); setDisclaimer(false); }}
                style={{
                  flex: 1, background: "#081828", border: "1px solid #1a4a7a", color: "#3aaaff",
                  padding: "11px 0", borderRadius: 7, cursor: "pointer", fontWeight: 700, fontSize: 14,
                }}
              >
                I Understand — Enter
              </button>
              <button
                onClick={() => window.close()}
                style={{
                  background: "#100408", border: "1px solid #3a1020", color: "#7a3a4a",
                  padding: "11px 16px", borderRadius: 7, cursor: "pointer", fontSize: 13,
                }}
              >
                Exit
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── TOP NAV ── */}
      <header style={{
        background: "#030810", borderBottom: "1px solid #0a1828",
        padding: "0 20px", height: 50,
        display: "flex", alignItems: "center", justifyContent: "space-between", flexShrink: 0,
      }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <span style={{ fontSize: 22 }}>🚀</span>
          <span style={{ color: "#3aaaff", fontWeight: 800, fontSize: 16, letterSpacing: 3 }}>SOLSCANNER</span>
          <span style={{
            background: "#030a14", border: "1px solid #0a2030",
            padding: "2px 8px", borderRadius: 4, color: "#1a5a7a", fontSize: 10, letterSpacing: 1,
          }}>v7 PRO</span>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          {!notifOk && (
            <button onClick={enableNotif} style={{
              background: "#030c06", border: "1px solid #1a4a1a", color: "#22aa44",
              padding: "5px 12px", borderRadius: 5, cursor: "pointer", fontSize: 11,
            }}>
              🔔 Enable Alerts
            </button>
          )}
          <span style={{ color: "#1a3a5a", fontSize: 11 }}>Scan #{scanCount} · {lastScan || "—"}</span>
          <div style={{
            display: "flex", alignItems: "center", gap: 7,
            background: scanning ? "#030c06" : "#030810",
            border: `1px solid ${scanning ? "#1a5a2a" : "#0a1828"}`,
            padding: "5px 12px", borderRadius: 6,
          }}>
            <div style={{
              width: 8, height: 8, borderRadius: "50%",
              background: scanning ? "#22d47b" : "#1a3040",
              boxShadow: scanning ? "0 0 10px #22d47b88" : "none",
              animation: scanning ? "pulse 1s infinite" : "none",
            }} />
            <span style={{ color: scanning ? "#22d47b" : "#1a3a5a", fontSize: 11, letterSpacing: 0.5 }}>
              {scanning ? "SCANNING…" : `NEXT ${countdown}s`}
            </span>
          </div>
          <button onClick={runScan} disabled={scanning} style={{
            background: scanning ? "#030810" : "#081828", border: "1px solid #1a4a7a",
            color: scanning ? "#1a3050" : "#3aaaff", padding: "5px 14px", borderRadius: 5,
            cursor: scanning ? "not-allowed" : "pointer", fontSize: 12, fontWeight: 600,
          }}>
            ⟳ Scan Now
          </button>
        </div>
      </header>

      {/* ── STAT BAR ── */}
      <div style={{
        background: "#030810", borderBottom: "1px solid #0a1828",
        padding: "7px 20px", display: "flex", gap: 8, alignItems: "center",
        flexWrap: "wrap", flexShrink: 0,
      }}>
        {[
          { label: "TOTAL",      val: stats.total,     color: "#2a6a9a", f: "ALL" },
          { label: "STRONG BUY", val: stats.strongBuy, color: "#22d47b", f: "STRONG BUY" },
          { label: "BUY",        val: stats.buy,       color: "#78d422", f: "BUY" },
          { label: "WATCH",      val: stats.watch,     color: "#f0c428", f: "WATCH" },
          { label: "AVOID/RUG",  val: stats.avoid,     color: "#f04f63", f: "AVOID" },
          { label: "GEM 5+",     val: stats.gem5,      color: "#28c4d4", f: "GEM5" },
          { label: "LP LOCKED",  val: stats.locked,    color: "#22d47b", f: "ALL" },
        ].map(({ label, val, color, f }) => (
          <button key={label} onClick={() => { setVFilter(f); setTab("scanner"); }} style={{
            background: vFilter === f && tab === "scanner" ? "#04101e" : "transparent",
            border: `1px solid ${vFilter === f && tab === "scanner" ? color + "66" : "#0a1828"}`,
            borderRadius: 6, padding: "5px 12px", cursor: "pointer",
            display: "flex", flexDirection: "column", alignItems: "center", gap: 2, minWidth: 68,
          }}>
            <span style={{ color, fontSize: 18, fontWeight: 800, lineHeight: 1 }}>{val}</span>
            <span style={{ color: "#1a3a5a", fontSize: 9, letterSpacing: 0.5 }}>{label}</span>
          </button>
        ))}
        <div style={{ flex: 1 }} />
        {(["scanner", "watchlist", "history"] as const).map(t => (
          <button key={t} onClick={() => setTab(t)} style={{
            background: tab === t ? "#04101e" : "transparent",
            border: `1px solid ${tab === t ? "#1a4a7a" : "#0a1828"}`,
            color: tab === t ? "#3aaaff" : "#1a3a5a",
            padding: "6px 16px", borderRadius: 6, cursor: "pointer",
            fontSize: 12, fontWeight: 600, letterSpacing: 0.5,
          }}>
            {t === "scanner" ? "📡 SCANNER"
              : t === "watchlist" ? `⭐ WATCHLIST (${watchlist.length})`
              : `📜 HISTORY (${history.length})`}
          </button>
        ))}
      </div>

      {/* ── HOT RIGHT NOW ── */}
      {tab !== "history" && hotTokens.length > 0 && (
        <div style={{
          background: "#030810", borderBottom: "1px solid #0a1828",
          padding: "8px 20px", flexShrink: 0,
        }}>
          <div style={{ color: "#f02844", fontSize: 10, letterSpacing: 2, marginBottom: 6, fontWeight: 700 }}>
            🔥 HOT RIGHT NOW
          </div>
          <div style={{ display: "flex", gap: 10 }}>
            {hotTokens.map((t, i) => (
              <HotCard key={t.id} token={t} livePrice={livePrices[t.pair]}
                rank={i} onClick={() => { setSelected(t); setTab("scanner"); }} />
            ))}
            {hotTokens.length < 3 && (
              <div style={{
                flex: 1, display: "flex", alignItems: "center", justifyContent: "center",
                background: "#030810", border: "1px dashed #0a1828",
                borderRadius: 10, color: "#1a3050", fontSize: 11, minHeight: 110,
              }}>
                More gems loading…
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── MC TIER + SORT BAR ── */}
      {tab !== "history" && (
        <div style={{
          background: "#020608", borderBottom: "1px solid #07101a",
          padding: "5px 20px", display: "flex", gap: 16, alignItems: "center", flexShrink: 0,
        }}>
          <div style={{ display: "flex", gap: 5, alignItems: "center" }}>
            <span style={{ color: "#0e2a3a", fontSize: 10, letterSpacing: 1 }}>MC:</span>
            {MC_TIERS.map(t => (
              <button key={t.label} onClick={() => setMcFilter(t.label)} style={{
                background: mcFilter === t.label ? t.color + "18" : "transparent",
                border: `1px solid ${mcFilter === t.label ? t.color + "88" : "#07101a"}`,
                color: mcFilter === t.label ? t.color : "#1a3a5a",
                padding: "3px 10px", borderRadius: 4, cursor: "pointer", fontSize: 10, fontWeight: 600,
              }}>
                {t.label}
              </button>
            ))}
          </div>
          <div style={{ width: 1, height: 16, background: "#0a1828" }} />
          <div style={{ display: "flex", gap: 5, alignItems: "center" }}>
            <span style={{ color: "#0e2a3a", fontSize: 10, letterSpacing: 1 }}>SORT:</span>
            {["NEWEST","PROMISE","VOLUME","VEL","GEM","SAFE","MCAP"].map(s => (
              <button key={s} onClick={() => setSortBy(s)} style={{
                background: sortBy === s ? "#04140e" : "transparent",
                border: `1px solid ${sortBy === s ? "#1a4a2a" : "#07101a"}`,
                color: sortBy === s ? "#22d47b" : "#1a3a5a",
                padding: "3px 10px", borderRadius: 4, cursor: "pointer", fontSize: 10, fontWeight: 600,
              }}>
                {s}
              </button>
            ))}
          </div>
          <span style={{ color: "#0e2a3a", fontSize: 10, marginLeft: "auto" }}>{displayed.length} TOKENS</span>
        </div>
      )}

      {/* ── MAIN CONTENT ── */}
      <div style={{ flex: 1, display: "flex", overflow: "hidden" }}>
        {tab === "history" ? (
          <HistoryPanel history={history} onClear={() => { setHistory([]); LS.set("ss7_hist", []); }} />
        ) : (
          <>
            {/* TOKEN LIST */}
            <div style={{ flex: 1, display: "flex", flexDirection: "column", overflow: "hidden" }}>
              {/* Column headers */}
              <div style={{
                display: "grid",
                gridTemplateColumns: "30px minmax(150px,1fr) 56px 48px 50px 56px 80px 76px 82px 28px 28px",
                padding: "5px 16px", background: "#020608", borderBottom: "1px solid #07101a",
                color: "#0e2a3a", fontSize: 10, letterSpacing: 0.5, flexShrink: 0,
              }}>
                <span /><span>TOKEN</span><span>AGE</span>
                <span>💎</span><span>💀</span><span>1H%</span>
                <span>VOL VEL</span><span>MC</span><span>VERDICT</span>
                <span>🔒</span><span>★</span>
              </div>

              <div style={{ flex: 1, overflowY: "auto" }}>
                {displayed.length === 0 ? (
                  <div style={{ padding: 40, textAlign: "center", color: "#1a3a5a", fontSize: 13 }}>
                    {scanning ? (
                      <>
                        <div style={{
                          fontSize: 32, marginBottom: 10, display: "inline-block",
                          animation: "spin 1.5s linear infinite",
                        }}>⟳</div>
                        <br />Scanning for new tokens…
                      </>
                    ) : tab === "watchlist" ? (
                      <>
                        <div style={{ fontSize: 32, marginBottom: 10 }}>⭐</div>
                        No tokens in watchlist<br />
                        <span style={{ fontSize: 11, color: "#0a2030" }}>Click ★ on any token to add it</span>
                      </>
                    ) : (
                      <>
                        <div style={{ fontSize: 32, marginBottom: 10 }}>🔍</div>
                        No tokens match your filters
                      </>
                    )}
                  </div>
                ) : displayed.map(token => {
                  const { color: vc } = verdictStyle(token.verdict);
                  const gemC = token.gemScore >= 7 ? "#22d47b" : token.gemScore >= 5 ? "#78d422" : token.gemScore >= 3 ? "#f0c428" : "#f04f63";
                  const rugC = token.rugScore <= 2 ? "#22d47b" : token.rugScore <= 4 ? "#78d422" : token.rugScore <= 6 ? "#f0c428" : "#f04f63";
                  const spark      = getSparkPts(token);
                  const isSelected = selected?.id === token.id;
                  const isNew      = newIds.has(token.id);
                  const live       = livePrices[token.pair];
                  const lChg1h     = live?.chg1h ?? token.chg1h;
                  const lVol5m     = live?.vol5m ?? token.vol5m;
                  const lVol1h     = live?.vol1h ?? token.vol1h;

                  return (
                    <div key={token.id}
                      onClick={() => setSelected(isSelected ? null : token)}
                      style={{
                        display: "grid",
                        gridTemplateColumns: "30px minmax(150px,1fr) 56px 48px 50px 56px 80px 76px 82px 28px 28px",
                        padding: "7px 16px", borderBottom: "1px solid #050c18",
                        cursor: "pointer", alignItems: "center",
                        background: isSelected ? "#04101e" : isNew ? "#04140a" : "transparent",
                        animation: isNew ? "slideIn 0.4s ease-out" : "none",
                        transition: "background 0.3s",
                      }}
                      onMouseEnter={e => { if (!isSelected) (e.currentTarget as HTMLDivElement).style.background = "#03080e"; }}
                      onMouseLeave={e => { if (!isSelected) (e.currentTarget as HTMLDivElement).style.background = isNew ? "#04140a" : "transparent"; }}
                    >
                      <Logo src={token.imageUrl} symbol={token.symbol} size={24} />

                      <div style={{ display: "flex", alignItems: "center", gap: 7, overflow: "hidden" }}>
                        <div style={{ minWidth: 0 }}>
                          <div style={{ display: "flex", alignItems: "center", gap: 5, flexWrap: "nowrap" }}>
                            <span style={{ color: "#c8dff0", fontWeight: 700, fontSize: 13, whiteSpace: "nowrap" }}>
                              {token.symbol}
                            </span>
                            <MCBadge mcap={token.mcap} />
                            {token.socials.twitter  && <span style={{ color: "#1d9bf0", fontSize: 9 }}>𝕏</span>}
                            {token.socials.telegram && <span style={{ color: "#2aabee",  fontSize: 9 }}>✈</span>}
                            {isNew && (
                              <span style={{
                                color: "#22d47b", fontSize: 9, fontWeight: 700,
                                animation: "fadeIn 0.3s ease-out",
                              }}>NEW</span>
                            )}
                          </div>
                          <div style={{
                            color: "#1a3a5a", fontSize: 9,
                            whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
                          }}>
                            {token.name.length > 18 ? token.name.slice(0, 18) + "…" : token.name}
                          </div>
                        </div>
                        {spark.length >= 2 && <Spark pts={spark} w={56} h={22} />}
                      </div>

                      <AgeCell createdAt={token.createdAt} />
                      <span style={{ color: gemC, fontWeight: 700, fontSize: 12 }}>{token.gemScore}/10</span>
                      <span style={{ color: rugC, fontSize: 12 }}>{token.rugScore}/10</span>
                      <LiveCell val={lChg1h} fmt={fmtPct} />
                      <VolVelCell vol5m={lVol5m} vol1h={lVol1h} />
                      <span style={{ color: "#2a5a7a", fontSize: 11 }}>{fmtUsd(token.mcap)}</span>
                      <span style={{ color: vc, fontSize: 10, fontWeight: 700, whiteSpace: "nowrap" }}>{token.verdict}</span>
                      <span style={{ fontSize: 12, color: token.lpLocked ? "#22d47b" : "#2a4a5a" }}>
                        {token.lpLocked ? "🔒" : "🔓"}
                      </span>
                      <button
                        onClick={e => { e.stopPropagation(); toggleWatch(token); }}
                        style={{
                          background: "none", border: "none", cursor: "pointer",
                          fontSize: 15, color: isWatched(token.id) ? "#f0c428" : "#1a3050", padding: 0,
                        }}
                      >★</button>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* ── SIDE PANEL ── */}
            <div style={{
              width: 424, borderLeft: "1px solid #0a1828",
              display: "flex", flexDirection: "column",
              overflow: "hidden", background: "#030810", flexShrink: 0,
            }}>
              {selected ? (
                <DetailPanel
                  token={selected}
                  candles={candleMap[selected.pair] ?? []}
                  fallback={fallbackMap[selected.pair] ?? []}
                  livePrice={livePrices[selected.pair]}
                  watched={isWatched(selected.id)}
                  onWatch={() => toggleWatch(selected)}
                  onBlacklist={() => blacklistToken(selected)}
                  onClose={() => setSelected(null)}
                />
              ) : (
                <div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
                  <div style={{ padding: "12px 16px", borderBottom: "1px solid #0a1828" }}>
                    <div style={{ color: "#0e2a3a", fontSize: 10, letterSpacing: 1, marginBottom: 10 }}>
                      SESSION OVERVIEW
                    </div>
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
                      {[
                        { label: "Total Tokens", val: stats.total,     color: "#2a6a9a" },
                        { label: "Strong Buy",   val: stats.strongBuy, color: "#22d47b" },
                        { label: "Buy",          val: stats.buy,       color: "#78d422" },
                        { label: "Watch",        val: stats.watch,     color: "#f0c428" },
                        { label: "Avoid / Rug",  val: stats.avoid,     color: "#f04f63" },
                        { label: "LP Locked",    val: stats.locked,    color: "#22d47b" },
                      ].map(s => (
                        <div key={s.label} style={{
                          background: "#04080e", border: "1px solid #0a1828",
                          borderRadius: 6, padding: "8px 10px",
                        }}>
                          <div style={{ color: "#1a3a5a", fontSize: 10, marginBottom: 4 }}>{s.label}</div>
                          <div style={{ color: s.color, fontSize: 20, fontWeight: 800 }}>{s.val}</div>
                        </div>
                      ))}
                    </div>
                    {!notifOk && (
                      <button onClick={enableNotif} style={{
                        width: "100%", marginTop: 8, background: "#030c06",
                        border: "1px solid #1a4a1a", color: "#22aa44",
                        padding: "8px 0", borderRadius: 6, cursor: "pointer",
                        fontSize: 12, fontWeight: 600,
                      }}>
                        🔔 Enable Alerts for Strong Buys
                      </button>
                    )}
                    {!BIRDEYE_KEY && (
                      <div style={{
                        marginTop: 8, background: "#100c04", border: "1px solid #3a2a0a",
                        borderRadius: 6, padding: "8px 10px", fontSize: 11, color: "#f0c428", lineHeight: 1.5,
                      }}>
                        ⚡ Add VITE_BIRDEYE_API_KEY to .env for real candle charts
                      </div>
                    )}
                  </div>
                  <div style={{ flex: 1, overflowY: "auto", padding: "10px 16px" }}>
                    <div style={{ color: "#0e2a3a", fontSize: 10, letterSpacing: 1, marginBottom: 8 }}>ACTIVITY LOG</div>
                    {log.length === 0 && (
                      <div style={{ color: "#0e2a3a", textAlign: "center", paddingTop: 20, fontSize: 12 }}>
                        Waiting for first scan…
                      </div>
                    )}
                    {log.map((e, i) => (
                      <div key={i} style={{
                        display: "flex", gap: 8, padding: "3px 0",
                        borderBottom: "1px solid #04080e",
                      }}>
                        <span style={{ color: "#0e2a3a", fontSize: 9, minWidth: 54, paddingTop: 1 }}>{e.t}</span>
                        <span style={{
                          fontSize: 11,
                          color: e.type === "success" ? "#22d47b" : e.type === "error" ? "#f04f63" : "#1a5a7a",
                        }}>
                          {e.msg}
                        </span>
                      </div>
                    ))}
                  </div>
                  <div style={{
                    padding: "8px 16px", borderTop: "1px solid #0a1828",
                    color: "#0e2a3a", fontSize: 10,
                  }}>
                    ← Click any token to view full analysis
                  </div>
                </div>
              )}
            </div>
          </>
        )}
      </div>

      <style>{`
        @keyframes pulse       { 0%,100%{opacity:1;} 50%{opacity:0.2;} }
        @keyframes urgentPulse { 0%,100%{opacity:1;} 50%{opacity:0.3;} }
        @keyframes slideIn     { from{opacity:0;transform:translateY(-6px);} to{opacity:1;transform:translateY(0);} }
        @keyframes fadeIn      { from{opacity:0;} to{opacity:1;} }
        @keyframes spin        { from{transform:rotate(0deg);} to{transform:rotate(360deg);} }
        ::-webkit-scrollbar       { width: 4px; }
        ::-webkit-scrollbar-track { background: #020608; }
        ::-webkit-scrollbar-thumb { background: #0a1828; border-radius: 4px; }
        ::-webkit-scrollbar-thumb:hover { background: #1a3a5a; }
        * { box-sizing: border-box; }
        button, a { font-family: inherit; }
      `}</style>
    </div>
  );
}
