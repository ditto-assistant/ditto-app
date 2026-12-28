/**
 * Runs `test` as on a browser without `URL.canParse`. Shadowed, not deleted:
 * the test environment's URL may inherit it.
 */
export async function withoutUrlCanParse(
  test: () => void | Promise<void>
): Promise<void> {
  const canParse = Object.getOwnPropertyDescriptor(URL, "canParse")
  Object.defineProperty(URL, "canParse", {
    value: undefined,
    configurable: true,
  })
  try {
    await test()
  } finally {
    if (canParse) Object.defineProperty(URL, "canParse", canParse)
    else Reflect.deleteProperty(URL, "canParse")
  }
}
