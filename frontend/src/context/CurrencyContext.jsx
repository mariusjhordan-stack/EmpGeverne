import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

/**
 * Moneda en que el cliente lee los precios. La tienda cobra en dólares; soles y euros son conversiones
 * indicativas con las mismas tasas del asesor (backend/advisor/currency.py): 1 USD = 3.38 PEN = 0.86 EUR.
 * La elección se guarda en el navegador y la comparten la tienda y el concierge.
 */
export const CURRENCIES = [
  { code: 'PEN', label: 'S/', name: 'Soles', rate: 3.38 },
  { code: 'USD', label: 'US$', name: 'Dólares', rate: 1 },
  { code: 'EUR', label: '€', name: 'Euros', rate: 0.86 },
];
const KEY = 'cg-currency';
const byCode = Object.fromEntries(CURRENCIES.map((c) => [c.code, c]));

function stored() {
  try { return byCode[localStorage.getItem(KEY)] ? localStorage.getItem(KEY) : 'PEN'; } catch { return 'PEN'; }
}

/** Precio en dólares escrito en una moneda: formatMoney(4150, 'PEN') -> "S/ 14,027.00". */
export function formatMoney(usd, code = 'USD', digits = 2) {
  const c = byCode[code] || byCode.USD;
  const n = new Intl.NumberFormat('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })
    .format((Number(usd) || 0) * c.rate);
  return `${c.label} ${n}`; // "S/ 14,027" · "US$ 4,150" · "€ 3,569"
}

const CurrencyContext = createContext(null);

export function CurrencyProvider({ children }) {
  const [currency, setCurrencyState] = useState(stored);

  const setCurrency = useCallback((code) => {
    if (!byCode[code]) return;
    setCurrencyState(code);
    try { localStorage.setItem(KEY, code); } catch { /* sin almacenamiento */ }
  }, []);

  // si se cambia en otra pestaña, esta también se actualiza
  useEffect(() => {
    const onStorage = (e) => { if (e.key === KEY && byCode[e.newValue]) setCurrencyState(e.newValue); };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const value = useMemo(() => ({
    currency,
    setCurrency,
    info: byCode[currency],
    /** Formatea un precio guardado en dólares en la moneda elegida. */
    format: (usd, digits = 2) => formatMoney(usd, currency, digits),
  }), [currency, setCurrency]);

  return <CurrencyContext.Provider value={value}>{children}</CurrencyContext.Provider>;
}

export function useCurrency() {
  const ctx = useContext(CurrencyContext);
  if (!ctx) throw new Error('useCurrency must be used within CurrencyProvider');
  return ctx;
}
