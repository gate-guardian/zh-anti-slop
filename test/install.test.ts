import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const ROOT_DIR = path.resolve(import.meta.dirname, "..");
const INSTALLER = path.join(ROOT_DIR, "scripts", "install.mjs");

test("install, doctor, and uninstall lifecycle", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "zh-slop-install-"));
  try {
    const pluginTarget = path.join(tmpDir, "installed-plugin");
    const installOut = execFileSync(
      process.execPath,
      [INSTALLER, "install", "--target", pluginTarget],
      { encoding: "utf8" },
    );
    assert.ok(installOut.includes("doctor 通过"));
    assert.ok(fs.existsSync(path.join(pluginTarget, "dist", "mcp.mjs")));
    assert.ok(fs.existsSync(path.join(pluginTarget, "data", "zh-freq.json")));
    assert.ok(fs.existsSync(path.join(pluginTarget, "data", "NOTICE.md")));
    assert.ok(fs.existsSync(path.join(pluginTarget, "rules", "AGENTS.md")));
    assert.ok(fs.existsSync(path.join(pluginTarget, "skills", "zh-style-guide", "SKILL.md")));

    const doctorOut = execFileSync(
      process.execPath,
      [INSTALLER, "doctor", "--target", pluginTarget],
      { encoding: "utf8" },
    );
    assert.ok(doctorOut.includes("doctor 通过"));

    execFileSync(process.execPath, [INSTALLER, "uninstall", "--target", pluginTarget], {
      encoding: "utf8",
    });
    assert.equal(fs.existsSync(pluginTarget), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("installer safety guards refuse deleting arbitrary dirs or repo parent dirs", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "zh-slop-install-safe-"));
  try {
    // 1. Existing arbitrary directory without plugin.json
    const foreignDir = path.join(tmpDir, "home-like");
    fs.mkdirSync(foreignDir, { recursive: true });
    fs.writeFileSync(path.join(foreignDir, "important.txt"), "keep", "utf8");

    for (const cmd of ["install", "uninstall"]) {
      const res = spawnSync(process.execPath, [INSTALLER, cmd, "--target", foreignDir], {
        encoding: "utf8",
      });
      assert.notEqual(res.status, 0);
      assert.ok(res.stderr.includes("缺少 plugin.json"));
      assert.equal(fs.existsSync(path.join(foreignDir, "important.txt")), true);
    }

    // 2. Existing directory with another plugin's plugin.json
    const otherPlugin = path.join(tmpDir, "other-plugin");
    fs.mkdirSync(otherPlugin, { recursive: true });
    fs.writeFileSync(path.join(otherPlugin, "plugin.json"), JSON.stringify({ name: "other" }));
    const otherRes = spawnSync(process.execPath, [INSTALLER, "uninstall", "--target", otherPlugin], {
      encoding: "utf8",
    });
    assert.notEqual(otherRes.status, 0);
    assert.ok(otherRes.stderr.includes("拒绝删除非 zh-anti-slop"));

    // 3. Parent directory of REPO_ROOT
    const repoParent = path.dirname(ROOT_DIR);
    const parentRes = spawnSync(process.execPath, [INSTALLER, "uninstall", "--target", repoParent], {
      encoding: "utf8",
    });
    assert.notEqual(parentRes.status, 0);
    assert.ok(parentRes.stderr.includes("拒绝删除源码仓库或其上级目录"));

    // 4. Symlink target can be unlinked cleanly
    const symLinkTarget = path.join(tmpDir, "linked-plugin");
    try {
      fs.symlinkSync(ROOT_DIR, symLinkTarget, process.platform === "win32" ? "junction" : "dir");
      execFileSync(process.execPath, [INSTALLER, "uninstall", "--target", symLinkTarget], {
        encoding: "utf8",
      });
      assert.equal(fs.existsSync(symLinkTarget), false);
      assert.equal(fs.existsSync(path.join(ROOT_DIR, "package.json")), true);
    } catch (err) {
      if (
        !(
          process.platform === "win32" &&
          err &&
          typeof err === "object" &&
          "code" in err &&
          (err as { code?: string }).code === "EPERM"
        )
      ) {
        throw err;
      }
    }

    // 5. Rejects unknown options, removed install-skills, and misplaced --link
    for (const badArgs of [
      ["install", "--unknown"],
      ["install-skills", "--to", tmpDir],
      ["doctor", "--link"],
    ]) {
      const bad = spawnSync(process.execPath, [INSTALLER, ...badArgs], { encoding: "utf8" });
      assert.notEqual(bad.status, 0);
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
