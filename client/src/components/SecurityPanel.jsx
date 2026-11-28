import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { api } from '../api.js';
import Icon from './Icon.jsx';
import CodeInput from './CodeInput.jsx';
import { Alert, Spinner } from './ui.jsx';

/** Shows the 10 one-time backup codes once, right after they're made. */
function BackupCodes({ codes, onDone }) {
  const [copied, setCopied] = useState(false);
  const text = codes.join('\n');
  return (
    <div className="sec-codes" role="region" aria-label="Backup codes">
      <p><b>Save these backup codes now.</b> Each one signs you in once if you lose your phone. We won't show them again.</p>
      <ol className="sec-code-list">{codes.map((c) => <li key={c} className="mono">{c}</li>)}</ol>
      <div className="sec-row">
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => navigator.clipboard?.writeText(text).then(() => setCopied(true))}>
          <Icon name="copy" size={16} /> {copied ? 'Copied' : 'Copy all'}
        </button>
        <a className="btn btn-secondary btn-sm" download="ai-scanner-backup-codes.txt" href={`data:text/plain;charset=utf-8,${encodeURIComponent(`AI Scanner backup codes\n\n${text}\n`)}`}>Download .txt</a>
        <button type="button" className="btn btn-primary btn-sm" onClick={onDone}>I saved them</button>
      </div>
    </div>
  );
}

/** Asks for the password (or a current code) before turning something off. */
function Confirm({ hasPassword, onSubmit, onCancel, label }) {
  const [v, setV] = useState('');
  return (
    <form className="sec-confirm" onSubmit={(e) => { e.preventDefault(); onSubmit(hasPassword ? { password: v } : { code: v }); }}>
      <label className="field">
        <span className="field-label">{hasPassword ? 'Your password' : 'A current authenticator or backup code'}</span>
        <input className="input" type={hasPassword ? 'password' : 'text'} value={v} onChange={(e) => setV(e.target.value)} autoComplete={hasPassword ? 'current-password' : 'one-time-code'} autoFocus />
      </label>
      <div className="sec-row">
        <button type="submit" className="btn btn-primary btn-sm" disabled={!v}>{label}</button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

export default function SecurityPanel() {
  const [s, setS] = useState(null);
  const [err, setErr] = useState('');
  const [ok, setOk] = useState('');
  const [codes, setCodes] = useState(null);
  const [mode, setMode] = useState(null); // totp-setup | phone | phone-code | disable-totp | disable-sms | regen
  const [setup, setSetup] = useState(null);
  const [code, setCode] = useState('');
  const [phone, setPhone] = useState('');
  const [sentTo, setSentTo] = useState('');

  useEffect(() => {
    api('/security').then(setS).catch((e) => setErr(e.message));
  }, []);

  const run = async (fn) => {
    setErr('');
    setOk('');
    try {
      await fn();
    } catch (e) {
      setErr(e.message);
      setCode('');
    }
  };
  const done = (r, msg) => {
    setS(r);
    if (r.backupCodes) setCodes(r.backupCodes);
    setMode(null);
    setCode('');
    if (msg) setOk(msg);
  };

  const startTotp = () => run(async () => {
    const r = await api('/security/totp/setup', { method: 'POST' });
    const qr = await QRCode.toDataURL(r.otpauthUrl, { margin: 1, width: 200, color: { dark: '#160a2b', light: '#ffffff' } });
    setSetup({ ...r, qr });
    setMode('totp-setup');
  });
  const enableTotp = (c = code) => run(async () => done(await api('/security/totp/enable', { method: 'POST', body: { code: c } }), 'Authenticator app is on. You will be asked for a code on new browsers.'));
  const sendPhone = (e) => {
    e.preventDefault();
    run(async () => {
      const r = await api('/security/phone', { method: 'POST', body: { phone } });
      setSentTo(r.phone);
      setMode('phone-code');
    });
  };
  const verifyPhone = (c = code) => run(async () => done(await api('/security/phone/verify', { method: 'POST', body: { code: c } }), 'Text-message codes are on.'));
  const disable = (method) => (proof) => run(async () => done(await api('/security/disable', { method: 'POST', body: { method, ...proof } }), method === 'totp' ? 'Authenticator app turned off.' : 'Text-message codes turned off.'));
  const regen = (proof) => run(async () => done(await api('/security/backup-codes', { method: 'POST', body: proof })));
  const forget = () => run(async () => {
    const r = await api('/security/forget-browsers', { method: 'POST' });
    setOk(r.forgotten ? `Forgot ${r.forgotten} trusted browser${r.forgotten === 1 ? '' : 's'}. They'll need a code next time.` : 'No browsers were trusted.');
  });

  if (!s) return <section className="panel sec"><h2>Sign-in security</h2>{err ? <Alert>{err}</Alert> : <Spinner label="Loading" />}</section>;
  const on = s.totp || s.sms;

  return (
    <section className="panel sec" aria-labelledby="sec-h">
      <div className="sec-head">
        <h2 id="sec-h">Sign-in security</h2>
        <span className={`sec-badge ${on ? 'is-on' : ''}`}>{on ? <><Icon name="shield" size={14} /> 2FA on</> : '2FA off'}</span>
      </div>
      <p className="muted small">Two-factor asks for a code from your phone when you sign in on a new browser. Even with your password, nobody else gets in.</p>
      <Alert>{err}</Alert>
      <Alert tone="success">{ok}</Alert>
      {codes && <BackupCodes codes={codes} onDone={() => setCodes(null)} />}

      <div className="sec-item">
        <span className="sec-ic is-purple"><Icon name="shield" size={20} /></span>
        <div className="sec-body">
          <b>Authenticator app</b>
          <small>{s.totp ? 'On. Codes from Google Authenticator, Authy, 1Password…' : 'Recommended. Works offline, no SMS fees.'}</small>
        </div>
        {s.totp
          ? <button type="button" className="btn btn-secondary btn-sm" onClick={() => setMode('disable-totp')}>Turn off</button>
          : mode !== 'totp-setup' && <button type="button" className="btn btn-primary btn-sm" onClick={startTotp}>Set up</button>}
      </div>
      {mode === 'totp-setup' && setup && (
        <div className="sec-setup">
          <img src={setup.qr} width="168" height="168" alt="QR code to add AI Scanner to your authenticator app" className="sec-qr" />
          <div className="stack">
            <p className="small"><b>1.</b> Scan this with your authenticator app. On this phone? Copy the key instead:</p>
            <code className="sec-key mono">{setup.secret}</code>
            <p id="totp-label" className="small"><b>2.</b> Type the 6-digit code it shows.</p>
            <CodeInput labelledBy="totp-label" value={code} onChange={setCode} onComplete={enableTotp} />
            <div className="sec-row">
              <button type="button" className="btn btn-primary btn-sm" disabled={code.length !== 6} onClick={() => enableTotp()}>Turn on</button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setMode(null); setCode(''); }}>Cancel</button>
            </div>
          </div>
        </div>
      )}
      {mode === 'disable-totp' && <Confirm hasPassword={s.hasPassword} label="Turn off authenticator" onSubmit={disable('totp')} onCancel={() => setMode(null)} />}

      <div className="sec-item">
        <span className="sec-ic is-pink"><Icon name="phone" size={20} /></span>
        <div className="sec-body">
          <b>Text message</b>
          <small>{s.sms ? `On. Codes go to ${s.phone}` : s.smsAvailable ? 'Get a code by SMS to your phone number.' : "Not available yet: SMS isn't set up on the server."}</small>
        </div>
        {s.sms
          ? <button type="button" className="btn btn-secondary btn-sm" onClick={() => setMode('disable-sms')}>Turn off</button>
          : s.smsAvailable && !['phone', 'phone-code'].includes(mode) && <button type="button" className="btn btn-primary btn-sm" onClick={() => setMode('phone')}>Set up</button>}
      </div>
      {mode === 'phone' && (
        <form className="sec-confirm" onSubmit={sendPhone}>
          <label className="field">
            <span className="field-label">Phone number</span>
            <input className="input" type="tel" inputMode="tel" autoComplete="tel" placeholder="0712 345 678 or +254 712 345 678" value={phone} onChange={(e) => setPhone(e.target.value)} autoFocus />
          </label>
          <div className="sec-row">
            <button type="submit" className="btn btn-primary btn-sm" disabled={phone.replace(/\D/g, '').length < 9}>Text me a code</button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setMode(null)}>Cancel</button>
          </div>
        </form>
      )}
      {mode === 'phone-code' && (
        <div className="sec-confirm">
          <p id="sms-label" className="small">Type the code we sent to {sentTo}.</p>
          <CodeInput labelledBy="sms-label" value={code} onChange={setCode} onComplete={verifyPhone} />
          <div className="sec-row">
            <button type="button" className="btn btn-primary btn-sm" disabled={code.length !== 6} onClick={() => verifyPhone()}>Turn on</button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setMode('phone')}>Change number</button>
          </div>
        </div>
      )}
      {mode === 'disable-sms' && <Confirm hasPassword={s.hasPassword} label="Turn off text codes" onSubmit={disable('sms')} onCancel={() => setMode(null)} />}

      {on && (
        <div className="sec-item">
          <span className="sec-ic is-lime"><Icon name="key" size={20} /></span>
          <div className="sec-body">
            <b>Backup codes</b>
            <small>{s.backupLeft} of 10 left. Use one if your phone is lost.</small>
          </div>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setMode('regen')}>New codes</button>
        </div>
      )}
      {mode === 'regen' && <Confirm hasPassword={s.hasPassword} label="Make new codes" onSubmit={regen} onCancel={() => setMode(null)} />}

      <div className="sec-item">
        <span className="sec-ic is-cyan"><Icon name="device" size={20} /></span>
        <div className="sec-body">
          <b>Trusted browsers</b>
          <small>Browsers you ticked "trust" skip the email check and 2FA for 30 days.</small>
        </div>
        <button type="button" className="btn btn-secondary btn-sm" onClick={forget}>Forget all</button>
      </div>
    </section>
  );
}
