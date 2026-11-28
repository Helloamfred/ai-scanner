import { useRef } from 'react';

const LENGTH = 6;

/** Six one-digit boxes; paste, autofill and backspace behave like one field. */
export default function CodeInput({ value, onChange, onComplete, invalid, describedBy, labelledBy = 'code-label', autoFocus = true }) {
  const refs = useRef([]);
  // Latest value, updated before focus moves, so onFocus never sees a stale render.
  const valueRef = useRef(value);
  valueRef.current = value;
  const update = (next) => {
    valueRef.current = next;
    onChange(next);
  };
  const digits = Array.from({ length: LENGTH }, (_, i) => value[i] || '');

  const setAt = (i, d) => {
    const cur = valueRef.current;
    const next = (cur.slice(0, i) + d + cur.slice(i + 1)).slice(0, LENGTH);
    update(next);
    if (next.length === LENGTH && /^\d{6}$/.test(next)) onComplete(next);
  };

  const onInput = (i) => (e) => {
    const raw = e.target.value.replace(/\D/g, '');
    if (!raw) return;
    if (raw.length > 1) {
      // Autofill or paste into one box.
      const next = (valueRef.current.slice(0, i) + raw).slice(0, LENGTH);
      update(next);
      refs.current[Math.min(next.length, LENGTH - 1)]?.focus();
      if (next.length === LENGTH) onComplete(next);
      return;
    }
    setAt(i, raw);
    if (i < LENGTH - 1) refs.current[i + 1]?.focus();
  };

  const onKeyDown = (i) => (e) => {
    if (e.key === 'Backspace') {
      e.preventDefault();
      const cur = valueRef.current;
      if (cur[i]) update(cur.slice(0, i) + cur.slice(i + 1));
      else if (i > 0) {
        update(cur.slice(0, i - 1) + cur.slice(i));
        refs.current[i - 1]?.focus();
      }
    } else if (e.key === 'ArrowLeft' && i > 0) refs.current[i - 1]?.focus();
    else if (e.key === 'ArrowRight' && i < LENGTH - 1) refs.current[i + 1]?.focus();
  };

  const onPaste = (e) => {
    const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, LENGTH);
    if (!pasted) return;
    e.preventDefault();
    update(pasted);
    refs.current[Math.min(pasted.length, LENGTH - 1)]?.focus();
    if (pasted.length === LENGTH) onComplete(pasted);
  };

  return (
    <div className={`code-boxes ${invalid ? 'has-error' : ''}`} role="group" aria-labelledby={labelledBy} aria-describedby={describedBy}>
      {digits.map((d, i) => (
        <input
          key={i}
          ref={(el) => (refs.current[i] = el)}
          className="code-box"
          inputMode="numeric"
          autoComplete={i === 0 ? 'one-time-code' : 'off'}
          maxLength={i === 0 ? LENGTH : 1}
          aria-label={`Digit ${i + 1} of ${LENGTH}`}
          aria-invalid={invalid ? 'true' : undefined}
          value={d}
          onChange={onInput(i)}
          onKeyDown={onKeyDown(i)}
          onPaste={onPaste}
          onFocus={(e) => {
            // Keep digits in order: jump to the first empty box.
            const len = valueRef.current.length;
            if (i > len) refs.current[len]?.focus();
            else e.target.select();
          }}
          autoFocus={autoFocus && i === 0}
        />
      ))}
    </div>
  );
}

