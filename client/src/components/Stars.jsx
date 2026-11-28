// Star rating: read-only display, or an accessible radio-group input.
const STAR = 'M12 3.5l2.6 5.3 5.9.9-4.25 4.1 1 5.85L12 16.9l-5.25 2.75 1-5.85L3.5 9.7l5.9-.9L12 3.5z';

function Star({ filled, size }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" className={filled ? 'star is-on' : 'star'}>
      <path d={STAR} />
    </svg>
  );
}

export function Stars({ value, size = 18 }) {
  const rounded = Math.round(value);
  return (
    <span className="stars" role="img" aria-label={`${value} out of 5 stars`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Star key={n} filled={n <= rounded} size={size} />
      ))}
    </span>
  );
}

const WORDS = { 1: 'Poor', 2: 'Fair', 3: 'Good', 4: 'Very good', 5: 'Excellent' };

export function StarInput({ value, onChange, name = 'rating' }) {
  return (
    <fieldset className="star-input">
      <legend>Your rating</legend>
      <div className="star-input-row">
        {[1, 2, 3, 4, 5].map((n) => (
          <label key={n} className="star-input-option" title={WORDS[n]}>
            <input type="radio" name={name} value={n} checked={value === n} onChange={() => onChange(n)} className="sr-only" />
            <Star filled={n <= value} size={30} />
            <span className="sr-only">{`${n} star${n > 1 ? 's' : ''}, ${WORDS[n]}`}</span>
          </label>
        ))}
        <span className="muted small" aria-hidden="true">{value ? WORDS[value] : 'Choose a rating'}</span>
      </div>
    </fieldset>
  );
}
