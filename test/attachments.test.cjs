const { test } = require("node:test"),
  assert = require("node:assert/strict");
const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path"),
  { randomUUID } = require("node:crypto");
const {
  AttachmentStore,
  attachmentIds,
  MAX_FILE_BYTES,
} = require("../src/attachments.cjs");
const { NoteStore, DraftStore, copyNotes } = require("../src/core.cjs");
const {
  newEntry,
  parseEntries,
  serializeEntries,
} = require("../src/entries.cjs");
function temp(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "suishi-assets-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}
test("attachments and reserved text round-trip without changing legacy text", () => {
  const ids = [randomUUID(), randomUUID()];
  const entries = [
    { ...newEntry(""), attachments: ids },
    newEntry("[[suishi-attachments:v1:WyJub3QiXQ==]]\n\\original\n"),
    newEntry("normal"),
  ];
  assert.deepEqual(parseEntries(serializeEntries(entries)), entries);
  assert.throws(() => attachmentIds(["../../secret"]));
  assert.throws(() => attachmentIds([ids[0], ids[0]]));
});
test("file import retains bytes after source removal and migrates image-independent attachment drafts", async (t) => {
  const root = temp(t),
    a = new NoteStore(path.join(root, "a")),
    b = new NoteStore(path.join(root, "b"));
  const source = path.join(root, "report.pdf");
  fs.writeFileSync(source, "original file data");
  const store = new AttachmentStore(a.root);
  const id = await store.importFile(source);
  fs.unlinkSync(source);
  assert.equal(fs.readFileSync(store.file(id), "utf8"), "original file data");
  const draft = { id: randomUUID(), text: "", attachments: [id] };
  new DraftStore(a.root).save("2026-12-02", draft);
  assert.deepEqual(a.list(), []);
  copyNotes(a, b);
  const target = new AttachmentStore(b.root);
  assert.equal(fs.readFileSync(target.file(id), "utf8"), "original file data");
  assert.deepEqual(new DraftStore(b.root).read("2026-12-02").attachments, [id]);
  fs.writeFileSync(target.file(id), "conflict");
  assert.throws(() => copyNotes(a, b), /同名附件/);
  assert.equal(fs.readFileSync(store.file(id), "utf8"), "original file data");
  assert.throws(() => store.file("../outside"));
});
test("oversize files and directories reject before import without a note", async (t) => {
  const root = temp(t),
    store = new AttachmentStore(root),
    source = path.join(root, "huge.bin");
  const fd = fs.openSync(source, "w");
  fs.ftruncateSync(fd, MAX_FILE_BYTES + 1);
  fs.closeSync(fd);
  await assert.rejects(store.importFile(source), /100 MB/);
  await assert.rejects(store.importFile(root), /100 MB/);
  assert.equal(fs.existsSync(path.join(root, "attachments")), false);
});
