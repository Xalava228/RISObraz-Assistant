export async function until<T>(
  fn: () => T | undefined,
  ms = 12000,
  reason: () => string = () => "Портал не загрузил необходимые данные.",
): Promise<T> {
  const end = Date.now() + ms;
  do {
    const value = fn();
    if (value !== undefined) return value;
    await new Promise((r) => setTimeout(r, 110));
  } while (Date.now() < end);
  throw Error(reason());
}
