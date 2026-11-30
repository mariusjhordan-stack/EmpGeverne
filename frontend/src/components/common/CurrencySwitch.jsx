import { CURRENCIES, useCurrency } from '../../context/CurrencyContext';

/** Selector de moneda (S/ · US$ · €): cambia todos los precios de la tienda y del concierge. */
export default function CurrencySwitch({ className = '' }) {
  const { currency, setCurrency } = useCurrency();
  return (
    <div className={`currency-switch ${className}`} role="radiogroup" aria-label="Moneda de los precios">
      {CURRENCIES.map((c) => (
        <button key={c.code} type="button" role="radio" aria-checked={currency === c.code}
          title={`Ver precios en ${c.name.toLowerCase()}`} onClick={() => setCurrency(c.code)}>
          {c.label}
        </button>
      ))}
    </div>
  );
}
