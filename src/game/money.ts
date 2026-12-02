const rubleFormat = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 0 });

export function rubles(amount: number): string {
  return `${amount < 0 ? '−' : ''}${rubleFormat.format(Math.abs(amount))} ₽`;
}
