// Posts desk signals in the subscribers' Telegram channel and Discord #signals channel,
// and threads updates (target hit, stop moved, closed) under the original post.
import { config } from '../config.js';
import { query } from '../db.js';
import { discord } from './discord.js';
import { telegram } from './telegram.js';

const n = (v) => (v === null || v === undefined ? null : Number(v));
// Keep the precision the desk sent, without trailing float noise.
const px = (v) => (v === null || v === undefined ? '–' : String(+Number(v).toPrecision(10)));

/** Code-locked signal: the channel gets a teaser, never the levels or direction. */
export function premiumText(s) {
  return [
    `🔒 Premium signal · ${s.pair}${s.timeframe ? ` · ${s.timeframe}` : ''} · ${Number(s.reward_ratio).toFixed(1)}R reward`,
    'Levels are private. Your personal trade code is in your DMs and on your dashboard.',
    `Paste it at ${config.appUrl}/dashboard to place the trade on your broker. Codes only work for the account they were sent to.`,
  ].join('\n');
}

export function announceText(s) {
  if (s.premium) return premiumText(s);
  const buy = s.direction === 'buy';
  const tps = [s.take_profit, s.take_profit_2, s.take_profit_3].map(n).filter((x) => x !== null);
  const lines = [
    `${buy ? '🟢 BUY' : '🔴 SELL'} ${s.pair}${s.timeframe ? ` · ${s.timeframe}` : ''}`,
    `Entry ${px(s.entry_price)}`,
    `Stop loss ${px(s.stop_loss)}`,
    ...tps.map((t, i) => `TP${i + 1} ${px(t)}`),
  ];
  if (s.setup) lines.push(`Setup: ${s.setup}`);
  if (s.confidence !== null && s.confidence !== undefined) lines.push(`Checklist score ${Math.round(Number(s.confidence) * 100)}%`);
  lines.push('Analysis, not financial advice. Manage your risk.');
  return lines.join('\n');
}

const R = (r) => (r === null || r === undefined ? '' : ` (${r > 0 ? '+' : ''}${Number(r).toFixed(2)}R)`);
export function updateText(before, after) {
  const parts = [];
  if (after.tp_hit > (before.tp_hit || 0)) parts.push(`TP${after.tp_hit} hit ✅`);
  if (n(after.stop_loss) !== n(before.stop_loss)) {
    if (after.premium && after.status === 'open') parts.push(n(after.stop_loss) === n(after.entry_price) ? 'stop moved to entry, now risk-free' : 'stop moved (see your broker)');
    else parts.push(n(after.stop_loss) === n(after.entry_price) ? `stop moved to entry (${px(after.stop_loss)}), now risk-free` : `stop moved to ${px(after.stop_loss)}`);
  }
  return parts.length ? `${after.pair}: ${parts.join(', ')}` : null;
}
export function closeText(s) {
  const head = { win: '✅ Closed in profit', loss: '❌ Stopped out', breakeven: '⚪ Closed at breakeven', expired: '⏱ Expired', cancelled: '⚪ Cancelled' }[s.status] || 'Closed';
  return `${s.pair}: ${head}${R(n(s.result_r))}${s.close_reason ? ` · ${s.close_reason}` : ''}`;
}

const tgOn = () => Boolean(config.telegram.botToken && config.telegram.chatId);
const dcOn = () => Boolean(config.discord.botToken && config.discord.signalsChannelId);

/** New signal: post it and remember the message ids. Never throws: a channel outage mustn't block publishing. */
export async function announce(signal) {
  const text = announceText(signal);
  const refs = {};
  if (tgOn()) {
    try {
      refs.tg = (await telegram.post(text)).message_id;
    } catch (err) {
      console.error('[broadcast] telegram:', err.message);
    }
  }
  if (dcOn()) {
    try {
      refs.dc = await discord.post(config.discord.signalsChannelId, text);
    } catch (err) {
      console.error('[broadcast] discord:', err.message);
    }
  }
  if (Object.keys(refs).length) await query(`UPDATE signals SET broadcast = $2 WHERE id = $1`, [signal.id, refs]);
  return refs;
}

/** Follow-up under the original post. */
export async function followUp(signal, text) {
  if (!text) return;
  const refs = signal.broadcast || {};
  if (tgOn()) await telegram.post(text, refs.tg).catch((err) => console.error('[broadcast] telegram:', err.message));
  if (dcOn()) await discord.post(config.discord.signalsChannelId, text, refs.dc).catch((err) => console.error('[broadcast] discord:', err.message));
}
