const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const { randomUUID, createHash } = require("node:crypto");
const { validId, atomicWrite } = require("./core.cjs");
const MAX_FILE_BYTES = 100 * 1024 * 1024;
const MAX_ATTACHMENTS = 10;
function attachmentIds(value = []) {
  if (
    !Array.isArray(value) ||
    value.length > MAX_ATTACHMENTS ||
    value.some((id) => !validId(id)) ||
    new Set(value).size !== value.length
  )
    throw new Error("每条记录最多添加 10 个附件。");
  return value;
}
class AttachmentStore {
  constructor(root, nativeImage) {
    this.root = path.join(root, "attachments");
    this.nativeImage = nativeImage;
  }
  directory(id) {
    if (!validId(id)) throw new Error("附件编号无效。");
    return path.join(this.root, id);
  }
  safeFile(id, name) {
    const file = path.join(this.directory(id), name);
    const realRoot = fs.realpathSync(this.root);
    const real = fs.realpathSync(file);
    if (!real.startsWith(realRoot + path.sep))
      throw new Error("附件路径无效。");
    return real;
  }
  info(id) {
    const data = JSON.parse(
      fs.readFileSync(this.safeFile(id, "meta.json"), "utf8"),
    );
    if (
      data.id !== id ||
      typeof data.name !== "string" ||
      typeof data.file !== "string" ||
      path.basename(data.file) !== data.file ||
      /[\\/]/.test(data.file)
    )
      throw new Error("附件信息损坏。");
    return data;
  }
  file(id) {
    return this.safeFile(id, this.info(id).file);
  }
  view(id) {
    try {
      const meta = this.info(id);
      this.file(id);
      return {
        id,
        name: meta.name,
        size: meta.size,
        image: meta.image,
        preview: meta.image ? `suishi-asset://${id}/preview` : null,
      };
    } catch {
      return { id, name: "附件不可用", missing: true };
    }
  }
  async importFile(source) {
    const stat = await fsp.stat(source);
    if (!stat.isFile() || stat.size > MAX_FILE_BYTES)
      throw new Error("请选择不超过 100 MB 的文件。");
    return this.importData(await fsp.readFile(source), path.basename(source));
  }
  async importData(bytes, name) {
    if (!Buffer.isBuffer(bytes) || bytes.length > MAX_FILE_BYTES)
      throw new Error("附件不能超过 100 MB。");
    const id = randomUUID();
    const dir = this.directory(id);
    await fsp.mkdir(dir, { recursive: true, mode: 0o700 });
    const cleanName =
      String(name)
        .replace(/[<>:"/\\|?*\x00-\x1f]/g, "_")
        .slice(-150) || "附件";
    const file = "file-" + cleanName;
    try {
      atomicWrite(path.join(dir, file), bytes);
      let image = false;
      if (
        /\.(png|jpe?g|webp|gif|bmp|tiff?)$/i.test(cleanName) &&
        bytes.length <= 30 * 1024 * 1024
      ) {
        const decoded = this.nativeImage.createFromBuffer(bytes);
        if (!decoded.isEmpty()) {
          const size = decoded.getSize();
          if (size.width * size.height <= 40000000) {
            const scale = Math.min(1, 1600 / Math.max(size.width, size.height));
            const preview =
              scale < 1
                ? decoded.resize({
                    width: Math.round(size.width * scale),
                    height: Math.round(size.height * scale),
                  })
                : decoded;
            atomicWrite(path.join(dir, "preview.png"), preview.toPNG());
            image = true;
          }
        }
      }
      atomicWrite(
        path.join(dir, "meta.json"),
        JSON.stringify({
          id,
          name: cleanName,
          file,
          size: bytes.length,
          image,
        }),
      );
      return id;
    } catch (error) {
      await fsp.rm(dir, { recursive: true, force: true });
      throw error;
    }
  }
  image(id) {
    if (!this.info(id).image) throw new Error("这个附件不是可识别的图片。");
    const decoded = this.nativeImage.createFromPath(this.file(id));
    if (decoded.isEmpty()) throw new Error("图片无法读取。");
    return decoded;
  }
}
function copyAttachments(sourceRoot, targetRoot) {
  const source = path.join(sourceRoot, "attachments"),
    target = path.join(targetRoot, "attachments");
  if (!fs.existsSync(source) || path.resolve(source) === path.resolve(target))
    return;
  const files = [];
  const scan = (dir, relative = "") => {
    for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
      if (item.isSymbolicLink())
        throw new Error("附件目录中存在符号链接，未切换保存位置。");
      const rel = path.join(relative, item.name),
        src = path.join(source, rel),
        dst = path.join(target, rel);
      if (item.isDirectory()) scan(src, rel);
      else if (item.isFile()) {
        if (fs.existsSync(dst)) {
          const hash = (file) =>
            createHash("sha256").update(fs.readFileSync(file)).digest("hex");
          if (hash(src) !== hash(dst))
            throw new Error(
              "目标文件夹存在不同内容的同名附件，请选择空文件夹。",
            );
        }
        files.push({ src, dst });
      }
    }
  };
  scan(source);
  for (const { src, dst } of files)
    if (!fs.existsSync(dst)) {
      fs.mkdirSync(path.dirname(dst), { recursive: true, mode: 0o700 });
      const tmp = dst + "." + randomUUID() + ".tmp";
      try {
        fs.copyFileSync(src, tmp);
        fs.chmodSync(tmp, 0o600);
        fs.renameSync(tmp, dst);
      } finally {
        if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
      }
    }
}
module.exports = {
  AttachmentStore,
  attachmentIds,
  copyAttachments,
  MAX_FILE_BYTES,
  MAX_ATTACHMENTS,
};
