export function normalizePrintScale(value) {
  const scale = Number(value)
  return Number.isInteger(scale) && scale >= 50 && scale <= 300 ? scale : 100
}
