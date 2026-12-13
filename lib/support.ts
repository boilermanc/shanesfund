// Only the operator-configured hosted checkout can be used. Never take a
// destination, payment amount, or ticket information from the incoming URL.
export function hostedCheckout(value?: string): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password) return null;
    return url.href;
  } catch {
    return null;
  }
}

export const supportCheckoutUrl = hostedCheckout(import.meta.env.VITE_SUPPORT_CHECKOUT_URL);
