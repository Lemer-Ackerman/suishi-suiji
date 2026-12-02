const { clipboard, ClipboardItem, nativeImage } = require("electron");
async function writeImage(image) {
  await clipboard.write([
    new ClipboardItem({
      "image/png": new Blob([new Uint8Array(image.toPNG())], {
        type: "image/png",
      }),
    }),
  ]);
}
async function readImage() {
  for (const item of await clipboard.read()) {
    const type = item.types.find((type) =>
      ["image/png", "image/jpeg", "image/webp", "image/bmp"].includes(type),
    );
    if (type) {
      const blob = await item.getType(type);
      return nativeImage.createFromBuffer(
        Buffer.from(await blob.arrayBuffer()),
      );
    }
  }
  return nativeImage.createEmpty();
}
module.exports = { writeImage, readImage };
