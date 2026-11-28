import { useEffect, useRef, useState } from 'react';

// Embeds an official TradingView widget (live prices). Docs: https://www.tradingview.com/widget-docs/
// Keep the attribution link: TradingView's terms require it.
export default function TradingViewWidget({ widget, config, height, className = '', title, lazy = false, credit = true }) {
  const ref = useRef(null);
  const configKey = JSON.stringify(config);
  const [visible, setVisible] = useState(!lazy);

  // Lazy widgets only load once they scroll into view, so a grid of cards stays fast.
  useEffect(() => {
    if (visible || !ref.current || typeof IntersectionObserver === 'undefined') {
      if (!visible) setVisible(true);
      return undefined;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true);
          io.disconnect();
        }
      },
      { rootMargin: '200px' },
    );
    io.observe(ref.current);
    return () => io.disconnect();
  }, [visible]);

  useEffect(() => {
    const host = ref.current;
    if (!host || !visible) return undefined;
    host.innerHTML = '';
    const inner = document.createElement('div');
    inner.className = 'tradingview-widget-container__widget';
    if (height) inner.style.height = '100%';
    host.appendChild(inner);
    const script = document.createElement('script');
    script.src = `https://s3.tradingview.com/external-embedding/embed-widget-${widget}.js`;
    script.async = true;
    script.type = 'text/javascript';
    script.text = configKey;
    host.appendChild(script);
    return () => {
      host.innerHTML = '';
    };
  }, [widget, configKey, height, visible]);

  return (
    <div className={`tv ${className}`}>
      <div ref={ref} className="tradingview-widget-container" style={height ? { height } : undefined} aria-label={title} />
      {credit && (
        <p className="tv-credit">
          <a href="https://www.tradingview.com/" rel="noopener nofollow" target="_blank">
            Market data by TradingView
          </a>
        </p>
      )}
    </div>
  );
}

export const TV_THEME = { colorTheme: 'light', isTransparent: true, locale: 'en' };
