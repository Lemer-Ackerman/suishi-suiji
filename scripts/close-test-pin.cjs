// A native window can disappear before Playwright receives the click acknowledgement.
module.exports = async function closeTestPin(pin) {
  await pin.locator("main").click({ button: "right" });
  const close = pin.locator("#close");
  await close.waitFor({ state: "visible" });
  await Promise.all([
    pin.waitForEvent("close", { timeout: 5000 }),
    close.click().catch((error) => {
      if (!pin.isClosed() || !error.message.includes("has been closed")) throw error;
    }),
  ]);
};
