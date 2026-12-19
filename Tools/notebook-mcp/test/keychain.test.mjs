import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { DEFAULT_ACCOUNT, KEYCHAIN_SERVICE, keychainAccount, readKeychainToken } from "../lib/keychain.mjs";
import { TOKEN } from "./helpers.mjs";

function fakeExecFile(outcome) {
  const calls = [];
  const execFile = (file, args, options, callback) => {
    calls.push({ file, args, options });
    if (outcome.error) callback(outcome.error, "", "");
    else callback(null, outcome.stdout, "");
  };
  return { execFile, calls };
}

describe("Keychain", () => {
  test("reads service gemsforge-notebooks for the account, with the token only on stdout", async () => {
    const fake = fakeExecFile({ stdout: `${TOKEN}\n` });
    const token = await readKeychainToken({ account: DEFAULT_ACCOUNT, execFile: fake.execFile });
    assert.equal(token, TOKEN);
    assert.equal(fake.calls.length, 1);
    const [{ file, args }] = fake.calls;
    assert.equal(file, "/usr/bin/security");
    assert.deepEqual(args, ["find-generic-password", "-s", KEYCHAIN_SERVICE, "-a", DEFAULT_ACCOUNT, "-w"]);
    assert.equal(KEYCHAIN_SERVICE, "gemsforge-notebooks");
    assert.equal(args.join(" ").includes("gfc_"), false);
  });

  test("a missing item says how to store one", async () => {
    const fake = fakeExecFile({ error: Object.assign(new Error("exit 44"), { code: 44 }) });
    await assert.rejects(
      readKeychainToken({ account: DEFAULT_ACCOUNT, execFile: fake.execFile }),
      /No token in Keychain for service gemsforge-notebooks, account "notebook MCP bridge"\. Store a notebook client token with: security add-generic-password/,
    );
  });

  test("other failures don't pass on the tool's output", async () => {
    const fake = fakeExecFile({ error: Object.assign(new Error(`boom ${TOKEN}`), { code: 51 }) });
    await assert.rejects(readKeychainToken({ account: DEFAULT_ACCOUNT, execFile: fake.execFile }), (error) => {
      assert.match(error.message, /Couldn't read the token from Keychain/);
      assert.equal(error.message.includes("gfc_TEST"), false);
      return true;
    });
  });

  test("refuses anything that isn't a gfc_ client token, such as an owner session token", async () => {
    for (const stdout of ["sessiontokenvalue1234567890abcdefghij\n", "gfc_short\n", "gfc_tooShortForAClientToken123\n", `${TOKEN} extra\n`, "\n"]) {
      const fake = fakeExecFile({ stdout });
      await assert.rejects(readKeychainToken({ account: DEFAULT_ACCOUNT, execFile: fake.execFile }), /isn't a gfc_ client token/);
    }
  });

  test("the account comes from GEMSFORGE_NOTEBOOKS_ACCOUNT, else the default", () => {
    assert.equal(keychainAccount({}), "notebook MCP bridge");
    assert.equal(keychainAccount({ GEMSFORGE_NOTEBOOKS_ACCOUNT: "  codex bridge " }), "codex bridge");
    assert.throws(() => keychainAccount({ GEMSFORGE_NOTEBOOKS_ACCOUNT: "" }), /1 to 128 printable characters/);
    assert.throws(() => keychainAccount({ GEMSFORGE_NOTEBOOKS_ACCOUNT: "a\nb" }), /1 to 128 printable characters/);
  });
});
