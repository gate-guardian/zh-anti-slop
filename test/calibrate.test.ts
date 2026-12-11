import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("calibrate.mjs supports grouped dev/test split and Wilson 95% CIs", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "zh-slop-calibrate-"));
  try {
    const sampleBody = [
      "清晨石桥边起了薄雾，他推开木门走过长街。",
      "街角早点摊刚刚揭开蒸笼，灶火映着木窗框。",
      "他顺手买下一笼热包子，坐到木凳上慢慢吃完。",
      "喝过半碗米汤后，他擦净桌面起身走进工坊。",
      "学徒已经扫完地面，正蹲在炉边清点铁锤与木锉。",
      "墙角木架上摆着几只旧油灯，灯芯剪得很齐。",
      "他检查完账本，把钥匙挂回门后的铜钩上。",
      "窗外风声渐停，石板路上的水渍正一点点晾干。",
      "对面米行拉起木栓，伙计扛着麻袋跨过门槛。",
      "院里老槐树抖落几片黄叶，落在水缸边沿。",
      "午时快到，师徒二人把打磨好的铜扣收进木盒。",
      "临出门前，他回手掩紧偏门，锁扣发出轻响。",
      "沿着石阶往下走时，渡口那头传来第一声船笛。",
      "几个挑担的货郎正排队登船，竹筐里装满青菜。",
      "码头木桩被水拍了一夜，绳缆还带着潮气。",
      "船老大稳住长篙，等最后两位客人跨上跳板。",
      "太阳刚爬过瓦背，河面浮起一层细碎金光。",
    ].join("\n");
    for (const groupName of ["g1", "g2", "g3", "g4"]) {
      const groupDir = path.join(tmpDir, groupName);
      fs.mkdirSync(groupDir, { recursive: true });
      fs.writeFileSync(path.join(groupDir, "ch1.txt"), `${groupName}：${sampleBody}`, "utf8");
    }

    const stdout = execFileSync(
      process.execPath,
      [
        path.join(ROOT_DIR, "scripts", "calibrate.mjs"),
        "--human",
        tmpDir,
        "--split",
        "0.5",
        "--group-by",
        "dir",
        "--min-hanzi",
        "20",
        "--json",
      ],
      { encoding: "utf8" },
    );
    const report = JSON.parse(stdout);
    assert.equal(report.split, 0.5);
    assert.equal(report.groupBy, "dir");
    assert.ok(report.dev);
    assert.ok(report.test);
    assert.ok(report.dev.humanUsed > 0);
    assert.ok(report.test.humanUsed > 0);

    const devGroups = new Set<string>(report.dev.humanGroupKeys);
    const testGroups = new Set<string>(report.test.humanGroupKeys);
    for (const key of devGroups) {
      assert.equal(testGroups.has(key), false);
    }
    const combined = new Set<string>([...devGroups, ...testGroups]);
    assert.deepEqual([...combined].map((k) => path.basename(k)).sort(), ["g1", "g2", "g3", "g4"]);

    assert.ok(Array.isArray(report.rules) && report.rules.length > 0);
    for (const rule of report.rules) {
      if (rule.humanEligible > 0) {
        assert.ok(rule.fprCI95);
        assert.ok(rule.fprCI95.low >= 0 && rule.fprCI95.low <= rule.fprCI95.high);
        assert.ok(rule.fprCI95.high <= 1);
      } else {
        assert.equal(rule.fprCI95, null);
      }
      assert.equal("precision" in rule, false);
      assert.equal("f1" in rule, false);
      assert.ok("lift" in rule);
    }

    const aiDir = fs.mkdtempSync(path.join(os.tmpdir(), "zh-slop-calibrate-ai-"));
    try {
      const aiPad = "清晨风吹过院墙下的老槐树，木门吱呀半掩，桌上摆着粗瓷茶碗与铜钥匙。".repeat(10);
      fs.writeFileSync(
        path.join(aiDir, "ai1.txt"),
        `他仿佛看清了一切，这仿佛是个陷阱，他仿佛听见脚步，又仿佛看到灯光。\n${aiPad}`,
        "utf8",
      );
      const humanPad = "清晨风吹过院墙下的老槐树，木门吱呀半掩，桌上摆着粗瓷茶碗与铜钥匙。".repeat(10);
      fs.writeFileSync(path.join(tmpDir, "g1", "ch2.txt"), humanPad, "utf8");
      const aiStdout = execFileSync(
        process.execPath,
        [
          path.join(ROOT_DIR, "scripts", "calibrate.mjs"),
          "--human",
          tmpDir,
          "--ai",
          aiDir,
          "--min-hanzi",
          "20",
          "--json",
        ],
        { encoding: "utf8" },
      );
      const aiReport = JSON.parse(aiStdout);
      const simileRule = aiReport.rules.find((r: { id: string }) => r.id === "density:simile-hedge");
      assert.ok(simileRule);
      assert.equal(typeof simileRule.lift, "number");
      assert.equal(simileRule.liftLowerBoundOnly, true);
      assert.equal("precision" in simileRule, false);
      assert.equal("f1" in simileRule, false);
    } finally {
      fs.rmSync(aiDir, { recursive: true, force: true });
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
