// Marketing copy in one place. Edit freely; nothing here is used for billing or access rules.
// Keep every claim true for your product. Don't add results, win rates or reviews you can't back up.

export const BRAND = {
  name: 'AI Scanner',
  tagline: 'Find the setups before you open a chart.',
  intro:
    'AI Scanner watches currency, gold and crypto pairs for you and sends the setups worth a closer look straight to your Telegram or Discord.',
  supportEmail: 'support@yourdomain.com',
};

export const FEATURES = [
  {
    icon: 'scan',
    title: 'Every pair watched for you',
    body: 'The scanner checks the majors, crosses, gold and crypto around the clock, so you don’t have to flip through charts.',
  },
  {
    icon: 'rank',
    title: 'Place trades in one tap',
    body: 'Link MetaTrader 4, MetaTrader 5 or OANDA. Approve a signal in Telegram, Discord or here and it goes straight to your broker with its stop and target, within the limits you set.',
  },
  {
    icon: 'send',
    title: 'Signals where you already are',
    body: 'Every signal lands in our private Telegram channel and Discord server the moment it goes out. Turn on notifications and you won’t miss one.',
  },
  {
    icon: 'device',
    title: 'Your account, your device',
    body: 'Channel access is tied to your own Telegram or Discord account. Shared links don’t work, and access ends with your plan.',
  },
];

export const STEPS = [
  { title: 'Create your account', body: 'Sign up with Google, Facebook, Apple or email, then confirm your email with a 6-digit code.' },
  { title: 'Pick a plan and pay', body: 'Choose 3 months or a full year. Pay with M-Pesa, crypto or card.' },
  { title: 'Get your signals', body: 'Connect Telegram, Discord or both. You’re added to the private channel automatically.' },
];

export const FAQ = [
  {
    q: 'Where do I receive the signals?',
    a: 'In our private Telegram channel, our private Discord server, or both. After you pay, you choose where you want them and connect your account in a couple of taps.',
  },
  {
    q: 'Can I share the channel link with a friend?',
    a: 'No. Each invite only works for the Telegram or Discord account connected to your subscription. Anyone else who uses it is turned away automatically.',
  },
  {
    q: 'Can signals be placed on my trading account automatically?',
    a: 'Yes, if you want. Link MetaTrader 4, MetaTrader 5 or OANDA, set your lot size and limits, then approve each signal with one tap, or let them go in automatically. It is off until you turn it on, and you can turn it off any time.',
  },
  {
    q: 'Do you see my MetaTrader password?',
    a: 'No. You type your MetaTrader login on the secure page of our connection partner, MetaApi. It never passes through our servers. OANDA API tokens are stored encrypted.',
  },
  {
    q: 'What happens when my plan ends?',
    a: 'You’re removed from the signal channels automatically. Renew any time and you can rejoin straight away.',
  },
  {
    q: 'Which payment methods can I use?',
    a: 'M-Pesa (you approve the payment on your phone), crypto (we give you a one-time deposit address) and card. Your plan starts as soon as the payment is confirmed.',
  },
  {
    q: 'Why does a subscription work on only one device?',
    a: 'Each plan is for one person. Locking it to one device keeps your account from being shared and keeps the price fair for everyone.',
  },
  {
    q: 'What if I get a new phone or computer?',
    a: "Sign in on the new device and choose Move subscription here. Your old device is signed out and you get an email confirming the change. You can move a limited number of times each month.",
  },
  {
    q: 'Does my plan renew automatically?',
    a: 'Card plans renew automatically until you cancel from Billing. M-Pesa and crypto plans are prepaid. When you pay again before they end, the new time is added on top.',
  },
  {
    q: 'How accurate is the scanner?',
    a: 'See the Track record page. It is calculated live from every signal the scanner has closed, wins and losses alike, so it shows the real number rather than a marketing claim. Past results don’t guarantee future ones.',
  },
  {
    q: 'Which pairs does it scan?',
    a: 'Major currency pairs, popular crosses, gold and the main crypto pairs. The Markets page lists them all with live prices.',
  },
  {
    q: 'How long does a crypto payment take?',
    a: 'Usually a few minutes, depending on the coin and network. The checkout page updates by itself once your deposit is confirmed.',
  },
];

// Pairs shown on the Markets page. Edit this list to match what your scanner really covers.
// `tv` is the TradingView symbol used for live prices and charts.
export const PAIR_GROUPS = [
  {
    name: 'Major currency pairs',
    tag: 'Major',
    pairs: [
      { pair: 'EUR/USD', name: 'Euro / US dollar', tv: 'FX:EURUSD' },
      { pair: 'GBP/USD', name: 'British pound / US dollar', tv: 'FX:GBPUSD' },
      { pair: 'USD/JPY', name: 'US dollar / Japanese yen', tv: 'FX:USDJPY' },
      { pair: 'USD/CHF', name: 'US dollar / Swiss franc', tv: 'FX:USDCHF' },
      { pair: 'AUD/USD', name: 'Australian dollar / US dollar', tv: 'FX:AUDUSD' },
      { pair: 'USD/CAD', name: 'US dollar / Canadian dollar', tv: 'FX:USDCAD' },
      { pair: 'NZD/USD', name: 'New Zealand dollar / US dollar', tv: 'FX:NZDUSD' },
    ],
  },
  {
    name: 'Crosses',
    tag: 'Cross',
    pairs: [
      { pair: 'EUR/GBP', name: 'Euro / British pound', tv: 'FX:EURGBP' },
      { pair: 'EUR/JPY', name: 'Euro / Japanese yen', tv: 'FX:EURJPY' },
      { pair: 'GBP/JPY', name: 'British pound / Japanese yen', tv: 'FX:GBPJPY' },
    ],
  },
  {
    name: 'Gold',
    tag: 'Metal',
    pairs: [{ pair: 'XAU/USD', name: 'Gold / US dollar', tv: 'OANDA:XAUUSD' }],
  },
  {
    name: 'Crypto',
    tag: 'Crypto',
    pairs: [
      { pair: 'BTC/USDT', name: 'Bitcoin / Tether', tv: 'BINANCE:BTCUSDT' },
      { pair: 'ETH/USDT', name: 'Ethereum / Tether', tv: 'BINANCE:ETHUSDT' },
    ],
  },
];

export const ALL_PAIRS = PAIR_GROUPS.flatMap((g) => g.pairs.map((p) => ({ ...p, group: g.name, tag: g.tag })));

// How a signal counts as a win or a loss. Shown on the Track record page; keep it in line with how
// your pipeline resolves signals through POST /api/admin/signals/:id/resolve.
export const METHODOLOGY = [
  'Every signal the scanner issues is logged the moment it goes out, with its pair, direction, entry, target and stop.',
  'A signal is a win if price reaches the target before the stop, and a loss if it reaches the stop first.',
  "Signals that hit neither before they expire are counted as expired. They're listed, but left out of the win rate.",
  'Win rate = wins ÷ (wins + losses). Nothing is removed or edited after the fact.',
];

// Brokers subscribers can connect by account ID. Server names are examples: the exact one is in the
// broker's email or the MetaTrader login screen.
export const BROKERS = [
  { id: 'deriv', name: 'Deriv', mark: 'De', kind: 'deriv', note: 'Account ID + API token', markets: 'Every signal, synthetic indices too' },
  { id: 'deriv-mt5', name: 'Deriv MT5', mark: 'D5', kind: 'mt5', note: 'Your Deriv MT5 login', servers: ['Deriv-Server', 'Deriv-Server-02', 'Deriv-Demo'], markets: 'Forex, gold, synthetic indices' },
  { id: 'exness', name: 'Exness', mark: 'Ex', kind: 'mt5', note: 'MT5 or MT4 login', servers: ['Exness-MT5Real', 'Exness-MT5Real8', 'Exness-MT5Trial', 'Exness-MT5Trial8'], suffix: 'm', markets: 'Forex, gold, crypto' },
  { id: 'icmarkets', name: 'IC Markets', mark: 'IC', kind: 'mt5', note: 'MT5 or MT4 login', servers: ['ICMarketsSC-MT5', 'ICMarketsSC-MT5-2', 'ICMarketsSC-Demo'], markets: 'Forex, gold, crypto' },
  { id: 'xm', name: 'XM', mark: 'XM', kind: 'mt5', note: 'MT5 or MT4 login', servers: ['XMGlobal-MT5', 'XMGlobal-MT5 2', 'XMGlobal-MT5 Demo'], markets: 'Forex, gold' },
  { id: 'pepperstone', name: 'Pepperstone', mark: 'Pe', kind: 'mt5', note: 'MT5 or MT4 login', servers: ['Pepperstone-MT5-Live01', 'Pepperstone-Demo'], markets: 'Forex, gold, crypto' },
  { id: 'hfm', name: 'HFM', mark: 'HF', kind: 'mt5', note: 'MT5 or MT4 login', servers: ['HFMarketsGlobal-Live', 'HFMarketsGlobal-Demo'], markets: 'Forex, gold' },
  { id: 'other-mt', name: 'Other MT4 / MT5 broker', mark: 'MT', kind: 'mt5', note: 'Any broker on MetaTrader', servers: [], markets: 'What your broker offers' },
  { id: 'oanda', name: 'OANDA', mark: 'OA', kind: 'oanda', note: 'Account ID + API token', markets: 'Forex, gold' },
  { id: 'paper', name: 'Paper account', mark: 'Pa', kind: 'paper', note: 'Practise the flow with no money', markets: 'Every signal, simulated' },
];
