/**
 * Browsers without a usable graphics card draw 3D on the processor instead,
 * which slows the whole app down, and some of them only admit it by name.
 */
const SOFTWARE = /swiftshader|llvmpipe|softpipe|software|basic render/i

export function hasGraphicsCard(): boolean {
  const gl = document
    .createElement("canvas")
    .getContext("webgl2", { failIfMajorPerformanceCaveat: true })
  if (!gl) return false
  const info = gl.getExtension("WEBGL_debug_renderer_info")
  const names = [gl.RENDERER, info?.UNMASKED_RENDERER_WEBGL].map((name) =>
    name ? String(gl.getParameter(name)) : ""
  )
  gl.getExtension("WEBGL_lose_context")?.loseContext()
  return !SOFTWARE.test(names.join(" "))
}
