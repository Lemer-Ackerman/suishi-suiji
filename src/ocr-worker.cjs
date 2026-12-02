const fs = require("node:fs");
const path = require("node:path");
const { createWorker } = require("tesseract.js");
// This process has no UI or network inputs. Models are bundled with the app.
process.parentPort.once("message", async ({ data }) => {
  let worker;
  const modelDir = fs.mkdtempSync(
    path.join(require("node:os").tmpdir(), "suishi-ocr-"),
  );
  try {
    for (const code of ["chi_sim", "eng"])
      fs.copyFileSync(
        path.join(
          path.dirname(require.resolve(`@tesseract.js-data/${code}`)),
          "4.0.0_best_int",
          `${code}.traineddata.gz`,
        ),
        path.join(modelDir, `${code}.traineddata.gz`),
      );
    const workerPath = require
      .resolve("tesseract.js/src/worker-script/node/index.js")
      .replace(/app\.asar([\\/])/, "app.asar.unpacked$1");
    worker = await createWorker("chi_sim+eng", 1, {
      workerPath,
      langPath: modelDir,
      cacheMethod: "none",
      errorHandler: () => {},
    });
    const result = await worker.recognize(Buffer.from(data));
    await worker.terminate();
    worker = null;
    fs.rmSync(modelDir, { recursive: true, force: true });
    process.parentPort.postMessage({ ok: true, text: result.data.text.trim() });
  } catch (error) {
    process.parentPort.postMessage({
      ok: false,
      error: String(error?.message || error),
    });
  } finally {
    if (worker) await worker.terminate();
    fs.rmSync(modelDir, { recursive: true, force: true });
  }
});
