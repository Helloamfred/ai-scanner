// Admin: choose where Markets & news gets its data and paste provider API keys.
// Keys are write-only: they go to the server, are stored encrypted, and only their last 4 characters
// come back. Subscribers never see a key; they see the finished rates, charts and headlines.
import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { Btn, Field, Seg, Toggle, Icon } from '../desk/ui/kit.jsx';
import { toast } from '../desk/core/store.js';

const list = (s) => s.split(',').map((x) => x.trim()).filter(Boolean);
const join = (a) => (a || []).join(', ');

const CARDS = [
  {
    group: 'Live markets',
    items: [
      { key: 'rates', title: 'Live rates', blurb: 'The ticker under the dashboard tabs and the rates grid.', providers: [['deriv', 'Deriv (free, streaming)'], ['twelvedata', 'Twelve Data (key)']], fields: [['symbols', 'Symbols', 'EUR/USD, XAU/USD, BTC/USD']] },
      { key: 'charts', title: 'Charts', blurb: 'Interactive chart with tabs for each symbol. TradingView needs no key.', providers: [['tradingview', 'TradingView'], ['off', 'Off']], fields: [['symbols', 'TradingView symbols', 'FX:EURUSD, OANDA:XAUUSD, BITSTAMP:BTCUSD']], interval: true },
      { key: 'investments', title: 'Trending investments', blurb: 'TradingView shows today’s top US movers. Twelve Data or Finnhub show quotes for your own list.', providers: [['tradingview', 'TradingView'], ['twelvedata', 'Twelve Data'], ['finnhub', 'Finnhub'], ['off', 'Off']], fields: [['symbols', 'Watchlist (for Twelve Data / Finnhub)', 'SPY, NVDA, AAPL, GLD']] },
    ],
  },
  {
    group: 'Data providers (API keys)',
    items: [
      { key: 'twelvedata', title: 'Twelve Data', blurb: 'Forex, crypto and stock quotes. Free plan: 800 calls a day.', link: 'https://twelvedata.com/pricing', keyLabel: 'API key' },
      { key: 'finnhub', title: 'Finnhub', blurb: 'Market news wire and stock quotes. Free plan available.', link: 'https://finnhub.io/register', keyLabel: 'API key', toggle: 'Show Finnhub headlines', fields: [['categories', 'News categories', 'general, forex, crypto, merger']] },
    ],
  },
  {
    group: 'News',
    items: [
      { key: 'nyt', title: 'The New York Times', blurb: 'Top stories from the sections you pick. Free key from the NYT developer portal (Top Stories API).', link: 'https://developer.nytimes.com/get-started', keyLabel: 'API key', toggle: 'Show NYT headlines', fields: [['sections', 'Sections', 'business, technology, us, world']] },
      { key: 'x', title: 'X (Twitter)', blurb: 'Most-engaged recent posts matching your search. Needs a paid X API plan (Basic or higher); reads are cached 15 minutes to save quota.', link: 'https://developer.x.com/en/portal/dashboard', keyLabel: 'Bearer token', toggle: 'Show trending posts', fields: [['query', 'Search', '(from:Reuters OR from:markets) (stocks OR forex) -is:retweet lang:en', 'text']] },
    ],
  },
];

function Card({ def, it, onSaved }) {
  const [cfg, setCfg] = useState(it.config);
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState(null);
  useEffect(() => setCfg(it.config), [it.config]);
  const dirty = JSON.stringify(cfg) !== JSON.stringify(it.config) || key;

  const save = async (extra = {}) => {
    setBusy('save');
    setMsg(null);
    try {
      const r = await api(`/admin/integrations/${def.key}`, { method: 'PUT', body: { config: cfg, ...(key ? { apiKey: key } : {}), ...extra } });
      setKey('');
      onSaved(r.integrations);
      toast(extra.clearKey ? `${def.title} key removed` : `${def.title} saved`, 'buy');
    } catch (e) {
      setMsg({ bad: true, text: e.message });
    } finally {
      setBusy('');
    }
  };
  const test = async () => {
    setBusy('test');
    setMsg(null);
    try {
      const r = await api(`/admin/integrations/${def.key}/test`, { method: 'POST' });
      setMsg({ text: r.message });
    } catch (e) {
      setMsg({ bad: true, text: e.message });
    } finally {
      setBusy('');
    }
  };

  const status = it.status || (it.needsKey ? (it.hasKey ? 'Key saved, not tested yet' : 'No key yet') : 'Ready');
  const good = /^Working|^Ready/.test(status);
  return (
    <section className="panel dk-card int-card">
      <header className="int-h">
        <div>
          <h3>{def.title}</h3>
          <p className="muted small">{def.blurb}</p>
        </div>
        <span className={`int-status ${good ? 'is-ok' : /^Error/.test(status) ? 'is-bad' : ''}`}>{status}</span>
      </header>

      {def.providers && <Seg label={`${def.title} source`} value={cfg.provider} onChange={(v) => setCfg({ ...cfg, provider: v })} options={def.providers} />}
      {def.toggle && <Toggle label={def.toggle} checked={cfg.enabled} onChange={(v) => setCfg({ ...cfg, enabled: v })} hint={!it.hasKey && cfg.enabled ? 'Add a key below or subscribers won’t see anything.' : undefined} />}
      {(def.fields || []).map(([f, label, ph, kind]) =>
        kind === 'text' ? (
          <Field key={f} label={label}><textarea className="input" rows={2} value={cfg[f] || ''} placeholder={ph} onChange={(e) => setCfg({ ...cfg, [f]: e.target.value })} /></Field>
        ) : (
          <Field key={f} label={label} hint="Separate with commas"><input className="input" value={join(cfg[f])} placeholder={ph} onChange={(e) => setCfg({ ...cfg, [f]: list(e.target.value) })} /></Field>
        ),
      )}
      {def.interval && <Seg label="Chart interval" value={cfg.interval} onChange={(v) => setCfg({ ...cfg, interval: v })} options={[['15', '15m'], ['60', '1h'], ['240', '4h'], ['D', '1D']]} />}
      {def.providers && ['twelvedata', 'finnhub'].includes(cfg.provider) && <p className="small int-note"><Icon name="info" size={15} /> Uses the {cfg.provider === 'finnhub' ? 'Finnhub' : 'Twelve Data'} key from the Data providers section.</p>}

      {it.needsKey && (
        <Field label={def.keyLabel} hint={it.hasKey ? `Saved key ends in ••••${it.hint}. Paste a new one to replace it.` : 'Stored encrypted on the server. Subscribers never see it.'}>
          <input className="input mono" type="password" autoComplete="off" spellCheck="false" value={key} placeholder={it.hasKey ? `••••••••${it.hint}` : 'Paste key'} onChange={(e) => setKey(e.target.value)} />
        </Field>
      )}
      {msg && <p className={`small ${msg.bad ? 'dk-err' : 'int-ok'}`} role="status">{msg.text}</p>}
      <div className="int-actions">
        <Btn kind="primary" small disabled={!dirty || busy} onClick={() => save()}>{busy === 'save' ? 'Saving…' : 'Save'}</Btn>
        {it.needsKey && it.hasKey && <Btn small disabled={Boolean(busy)} onClick={test}>{busy === 'test' ? 'Testing…' : 'Test key'}</Btn>}
        {it.needsKey && it.hasKey && <Btn kind="ghost" small disabled={Boolean(busy)} onClick={() => save({ clearKey: true })}>Remove key</Btn>}
        {def.link && <a className="int-link small" href={def.link} target="_blank" rel="noopener noreferrer">Get a key</a>}
      </div>
    </section>
  );
}

export default function Integrations() {
  const [items, setItems] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    api('/admin/integrations').then((d) => setItems(d.integrations)).catch((e) => setError(e.message));
  }, []);
  if (error) return <div className="dk-screen"><p className="dk-err" role="alert">{error}</p></div>;
  if (!items) return <div className="dk-screen"><p className="muted">Loading…</p></div>;
  const byKey = Object.fromEntries(items.map((x) => [x.key, x]));
  return (
    <div className="dk-screen int">
      <div className="panel dk-card int-intro">
        <Icon name="lock" />
        <p className="small">Choose what subscribers see under <b>Markets &amp; news</b>. API keys you paste here stay on the server, encrypted. Subscribers only see the finished prices and headlines.</p>
      </div>
      {CARDS.map((g) => (
        <div key={g.group} className="int-group">
          <h2 className="int-gh">{g.group}</h2>
          <div className="int-grid">
            {g.items.map((def) => byKey[def.key] && <Card key={def.key} def={def} it={byKey[def.key]} onSaved={setItems} />)}
          </div>
        </div>
      ))}
    </div>
  );
}
