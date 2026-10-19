export type ImageCrop = { x: number; y: number; width: number; height: number }
export type ImageEditRecipe = {
  rotation: 0 | 90 | 180 | 270
  flipX: boolean
  flipY: boolean
  brightness: number
  contrast: number
  saturation: number
  crop: ImageCrop
}

export const initialImageEdit: ImageEditRecipe = {
  rotation: 0,
  flipX: false,
  flipY: false,
  brightness: 100,
  contrast: 100,
  saturation: 100,
  crop: { x: 0, y: 0, width: 1, height: 1 },
}

export const imageEditChanged = (recipe: ImageEditRecipe) =>
  JSON.stringify(recipe) !== JSON.stringify(initialImageEdit)

export function drawImageEdit(
  image: ImageBitmap,
  recipe: ImageEditRecipe,
  canvas: HTMLCanvasElement,
  maxEdge = Number.POSITIVE_INFINITY
) {
  const sideways = recipe.rotation === 90 || recipe.rotation === 270
  const naturalWidth = sideways ? image.height : image.width
  const naturalHeight = sideways ? image.width : image.height
  const scale = Math.min(1, maxEdge / Math.max(naturalWidth, naturalHeight))
  canvas.width = Math.max(1, Math.round(naturalWidth * scale))
  canvas.height = Math.max(1, Math.round(naturalHeight * scale))
  const context = canvas.getContext("2d")
  if (!context) throw new Error("Image editing is unavailable in this browser.")
  context.clearRect(0, 0, canvas.width, canvas.height)
  context.save()
  context.translate(canvas.width / 2, canvas.height / 2)
  context.rotate((recipe.rotation * Math.PI) / 180)
  context.scale(recipe.flipX ? -1 : 1, recipe.flipY ? -1 : 1)
  context.filter = `brightness(${recipe.brightness}%) contrast(${recipe.contrast}%) saturate(${recipe.saturation}%)`
  const width = image.width * scale
  const height = image.height * scale
  context.drawImage(image, -width / 2, -height / 2, width, height)
  context.restore()
  return canvas
}

export async function exportImageEdit(blob: Blob, recipe: ImageEditRecipe) {
  const image = await createImageBitmap(blob)
  try {
    const sideways = recipe.rotation === 90 || recipe.rotation === 270
    const width = sideways ? image.height : image.width
    const height = sideways ? image.width : image.height
    if (width * height > 40_000_000)
      throw new Error("This image is too large to edit in the browser.")
    const full = drawImageEdit(image, recipe, document.createElement("canvas"))
    const crop = recipe.crop
    const x = Math.min(
      full.width - 1,
      Math.max(0, Math.round(crop.x * full.width))
    )
    const y = Math.min(
      full.height - 1,
      Math.max(0, Math.round(crop.y * full.height))
    )
    const cropped = document.createElement("canvas")
    cropped.width = Math.max(
      1,
      Math.min(full.width - x, Math.round(crop.width * full.width))
    )
    cropped.height = Math.max(
      1,
      Math.min(full.height - y, Math.round(crop.height * full.height))
    )
    const context = cropped.getContext("2d")
    if (!context)
      throw new Error("Image editing is unavailable in this browser.")
    context.drawImage(
      full,
      x,
      y,
      cropped.width,
      cropped.height,
      0,
      0,
      cropped.width,
      cropped.height
    )
    return await new Promise<Blob>((resolve, reject) =>
      cropped.toBlob(
        (result) =>
          result
            ? resolve(result)
            : reject(new Error("The edited image could not be encoded.")),
        "image/png"
      )
    )
  } finally {
    image.close()
  }
}
