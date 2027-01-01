/** The app's fmtMoney without the app around it, for the edge functions. */
export const fmtMoney = (n: number) => `$${n.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`;
