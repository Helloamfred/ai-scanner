import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { fmtKes, fmtUsd, PLAN_INFO, yearlySavings } from '../format.js';
import Icon from '../components/Icon.jsx';
import { Alert, Logo, Spinner, Stepper } from '../components/ui.jsx';
import { CardPanel, CryptoPanel, MockPanel, MpesaPanel } from '../components/PaymentPanels.jsx';

const METHODS = [
  { id: 'mpesa', label: 'M-Pesa', note: 'Prompt on your phone', icon: 'phone' },
  { id: 'crypto', label: 'Crypto', note: 'USDT, BTC, ETH', icon: 'coin' },
  { id: 'stripe', label: 'Card', note: 'Visa, Mastercard', icon: 'card' },
  { id: 'mock', label: 'Test payment', note: 'Development only', icon: 'shield' },
];

function totalFor(method, prices) {
  if (method === 'mpesa' && prices.kes) return fmtKes(prices.kes);
  if (method === 'crypto' && prices.usd) return fmtUsd(prices.usd);
  if (method === 'stripe') return 'Shown on Stripe';
  if (method === 'mock') return 'Free (test)';
  return '—';
}

export default function Plans() {
  const { access, refresh, logout } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const renewing = params.get('renew') === '1' && access.subscription?.canExtend;
  const [billing, setBilling] = useState(null);
  const [plan, setPlan] = useState('yearly');
  const [method, setMethod] = useState(null);
  const [loadError, setLoadError] = useState('');

  useEffect(() => {
    api('/billing/config')
      .then((cfg) => {
        setBilling(cfg);
        const first = METHODS.find((m) => cfg.methods[m.id] && !(renewing && m.id === 'stripe'));
        setMethod(first?.id || null);
      })
      .catch((err) => setLoadError(err.message));
  }, [renewing]);

  async function onPaid() {
    const next = await refresh();
    navigate(`/${next.next}`, { replace: true });
  }

  const available = billing ? METHODS.filter((m) => billing.methods[m.id] && !(renewing && m.id === 'stripe')) : [];
  const prices = billing?.plans?.[plan] || {};
  const savings = yearlySavings(billing?.plans);
  const ended = ['active', 'canceled', 'past_due', 'unpaid'].includes(access.subscription?.status);

  const optionPrice = (id) => {
    const p = billing?.plans?.[id] || {};
    if (method === 'crypto' && p.usd) return fmtUsd(p.usd);
    if (p.kes) return fmtKes(p.kes);
    if (p.usd) return fmtUsd(p.usd);
    return null;
  };

  return (
    <div className="flow-page">
      <header className="flow-header">
        <Logo />
        {renewing ? (
          <Link to="/dashboard" className="btn btn-ghost btn-sm">
            <Icon name="arrowLeft" size={18} /> Back to dashboard
          </Link>
        ) : (
          <button type="button" className="btn btn-ghost btn-sm" onClick={logout}>
            <Icon name="logout" size={18} /> Sign out
          </button>
        )}
      </header>
      {!renewing && (
        <div className="flow-stepper">
          <Stepper current={2} />
        </div>
      )}

      <main className="flow-main">
        <div className="checkout">
          <div className="checkout-main">
            <div>
              <h1>{renewing ? 'Add more time' : ended ? 'Renew your plan' : 'Choose your plan'}</h1>
              <p className="checkout-sub">
                {renewing
                  ? `Your plan runs until ${new Date(access.subscription.currentPeriodEnd).toLocaleDateString()}. New time is added after that date.`
                  : ended
                    ? 'Your plan has ended. Renew to open the Pairs Dashboard again.'
                    : 'Your dashboard unlocks as soon as your payment is confirmed.'}
              </p>
            </div>

            {loadError && <Alert>{loadError}</Alert>}
            {!billing && !loadError && <Spinner label="Loading plans" />}

            {billing && (
              <>
                <section className="checkout-section" aria-labelledby="plan-h">
                  <h2 id="plan-h">Plan</h2>
                  <div className="plan-options" role="radiogroup" aria-labelledby="plan-h">
                    {['quarterly', 'yearly'].map((id) => {
                      const info = PLAN_INFO[id];
                      const price = optionPrice(id);
                      return (
                        <button
                          key={id}
                          type="button"
                          role="radio"
                          aria-checked={plan === id}
                          className={`plan-option ${plan === id ? 'is-picked' : ''}`}
                          onClick={() => setPlan(id)}
                        >
                          <span className="plan-option-head">
                            <span className="plan-option-name">{info.name}</span>
                            <span className="radio-dot" aria-hidden="true" />
                          </span>
                          <span className="plan-option-price">{price || 'Price at checkout'}</span>
                          <span className="muted small">
                            {info.length} of access
                            {id === 'yearly' && savings ? `, save ${savings}` : ''}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </section>

                <section className="checkout-section" aria-labelledby="method-h">
                  <h2 id="method-h">Payment method</h2>
                  {available.length === 0 ? (
                    <Alert>Payments aren't available right now. Please check back soon.</Alert>
                  ) : (
                    <>
                      <div className="methods" role="radiogroup" aria-labelledby="method-h">
                        {available.map((m) => (
                          <button
                            key={m.id}
                            type="button"
                            role="radio"
                            aria-checked={method === m.id}
                            className={`method ${method === m.id ? 'is-active' : ''}`}
                            onClick={() => setMethod(m.id)}
                          >
                            <Icon name={m.icon} size={22} />
                            <span>
                              {m.label}
                              <small>{m.note}</small>
                            </span>
                          </button>
                        ))}
                      </div>
                      <div className="panel method-panel">
                        {/* key resets a half-finished payment when the plan changes */}
                        {method === 'stripe' && <CardPanel key={plan} plan={plan} />}
                        {method === 'mpesa' && <MpesaPanel key={plan} plan={plan} price={prices.kes} onPaid={onPaid} />}
                        {method === 'crypto' && <CryptoPanel key={plan} plan={plan} price={prices.usd} currencies={billing.cryptoCurrencies} onPaid={onPaid} />}
                        {method === 'mock' && <MockPanel key={plan} plan={plan} onPaid={onPaid} />}
                      </div>
                    </>
                  )}
                </section>
              </>
            )}
          </div>

          <aside className="panel summary" aria-labelledby="summary-h">
            <h2 id="summary-h">Order summary</h2>
            <div className="summary-row"><span>Plan</span><span>{PLAN_INFO[plan].name}</span></div>
            <div className="summary-row"><span>Access</span><span>{PLAN_INFO[plan].length}</span></div>
            <div className="summary-row">
              <span>Renewal</span>
              <span>{method === 'stripe' ? `Automatic, ${PLAN_INFO[plan].per}` : 'One-time payment'}</span>
            </div>
            <div className="summary-row"><span>Devices</span><span>1</span></div>
            <div className="summary-total">
              <span>Total</span>
              <strong>{billing ? totalFor(method, prices) : '…'}</strong>
            </div>
            <p className="summary-note"><Icon name="device" size={16} /> Your plan is locked to the device you activate next.</p>
            <p className="summary-note"><Icon name="shield" size={16} /> Payments go through M-Pesa, NOWPayments or Stripe. We never see your PIN or card number.</p>
          </aside>
        </div>
      </main>
    </div>
  );
}
