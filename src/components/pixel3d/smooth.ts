import * as THREE from "three"
import { FullScreenQuad } from "three/examples/jsm/postprocessing/Pass.js"

/**
 * Every pixel of a picture is the mix of this many across and down. More makes
 * the edges smoother. Big pictures get by with fewer, which keeps the drawing
 * they are mixed from to about `ROOM` pixels wide.
 */
const MOST = 4
const FEWEST = 2
const ROOM = 1100
export const finerFor = (w: number, h: number) =>
  Math.min(MOST, Math.max(FEWEST, Math.floor(ROOM / Math.max(w, h))))

/**
 * Draws a picture several times finer than it will be shown, then mixes it
 * down on the graphics card, so outlines have no steps on any screen.
 */
export class Smooth {
  /** The fine drawing. It grows to fit the biggest picture so far. */
  private readonly fine = new THREE.WebGLRenderTarget(1, 1, {
    colorSpace: THREE.SRGBColorSpace,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
  })
  private readonly mix = new THREE.ShaderMaterial({
    uniforms: {
      fine: { value: this.fine.texture },
      finer: { value: MOST },
      corner: { value: new THREE.Vector2() },
    },
    blending: THREE.NoBlending,
    depthTest: false,
    depthWrite: false,
    vertexShader: `
      void main() {
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }`,
    // Colours are mixed as the page would mix them: sRGB, times their alpha.
    fragmentShader: `
      uniform sampler2D fine;
      uniform int finer;
      uniform vec2 corner;
      void main() {
        ivec2 from = ivec2(gl_FragCoord.xy - corner) * finer;
        vec4 sum = vec4(0.0);
        for (int y = 0; y < finer; y++)
          for (int x = 0; x < finer; x++) {
            vec4 c = texelFetch(fine, from + ivec2(x, y), 0);
            if (c.a > 0.0)
              sum += vec4(sRGBTransferOETF(vec4(c.rgb / c.a, 1.0)).rgb * c.a, c.a);
          }
        gl_FragColor = sum / float(finer * finer);
      }`,
  })
  private readonly quad = new FullScreenQuad(this.mix)

  constructor(private readonly renderer: THREE.WebGLRenderer) {}

  /** Draws the scene at `x`, `y` on the renderer's own canvas. */
  render(
    scene: THREE.Scene,
    camera: THREE.Camera,
    x: number,
    y: number,
    w: number,
    h: number
  ) {
    const { renderer, fine } = this
    const { finer, corner } = this.mix.uniforms
    finer.value = finerFor(w, h)
    corner.value.set(x, y)
    const across = w * finer.value
    const down = h * finer.value
    if (across > fine.width || down > fine.height)
      fine.setSize(Math.max(across, fine.width), Math.max(down, fine.height))
    fine.viewport.set(0, 0, across, down)
    fine.scissor.set(0, 0, across, down)
    fine.scissorTest = true
    renderer.setRenderTarget(fine)
    renderer.clear()
    renderer.render(scene, camera)
    renderer.setRenderTarget(null)
    renderer.setViewport(x, y, w, h)
    renderer.setScissor(x, y, w, h)
    this.quad.render(renderer)
  }

  /** Prepares the shaders in the background. */
  async compile(scene: THREE.Scene, camera: THREE.Camera) {
    const { renderer } = this
    renderer.setRenderTarget(this.fine)
    const ready = renderer.compileAsync(scene, camera)
    renderer.setRenderTarget(null)
    await ready
  }

  dispose() {
    this.fine.dispose()
    this.mix.dispose()
    this.quad.dispose()
  }
}
