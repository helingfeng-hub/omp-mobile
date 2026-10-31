import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { loadConfig } from "../src/config.js";
import { applyWslDefaults, wslUncPath } from "../src/wsl-defaults.js";

test("wslUncPath maps a WSL path to the wsl$ share", () => {
  assert.equal(
    wslUncPath("Ubuntu", "/home/me/.omp/agent/sessions"),
    "\\\\wsl$\\Ubuntu\\home\\me\\.omp\\agent\\sessions",
  );
  assert.equal(wslUncPath("", "/home/me/.omp/agent/sessions"), "");
  assert.equal(wslUncPath("Ubuntu", ""), "");
});

test("applyWslDefaults fills only implicit Windows settings", () => {
  const config = {
    wslDistro: "Ubuntu",
    roots: ["/fallback"],
    ompBin: "omp",
    sessionDir: "C:\\fallback",
    rootsExplicit: false,
    ompBinExplicit: false,
    sessionDirExplicit: false,
  };
  assert.equal(
    applyWslDefaults(config, {
      home: "/home/me",
      root: "/home/me/projects",
      omp: "/home/me/.local/bin/omp",
    }),
    true,
  );
  assert.deepEqual(config.roots, ["/home/me/projects"]);
  assert.equal(config.ompBin, "/home/me/.local/bin/omp");
  assert.equal(
    config.sessionDir,
    "\\\\wsl$\\Ubuntu\\home\\me\\.omp\\agent\\sessions",
  );
});

test("applyWslDefaults keeps explicit settings", () => {
  const config = {
    wslDistro: "Ubuntu",
    roots: ["/srv/app"],
    ompBin: "/opt/omp",
    sessionDir: "C:\\sessions",
    rootsExplicit: true,
    ompBinExplicit: true,
    sessionDirExplicit: true,
  };
  assert.equal(
    applyWslDefaults(config, {
      home: "/home/me",
      root: "/home/me/projects",
      omp: "/home/me/.local/bin/omp",
    }),
    false,
  );
  assert.deepEqual(config.roots, ["/srv/app"]);
  assert.equal(config.ompBin, "/opt/omp");
  assert.equal(config.sessionDir, "C:\\sessions");
});

test("loadConfig marks whether WSL settings were explicit", () => {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "omp-config-"));
  try {
    const implicit = loadConfig({
      OMP_REMOTE_ADAPTER: "wsl",
      OMP_REMOTE_STATE_DIR: stateDir,
      OMP_REMOTE_TOKEN: "x".repeat(32),
    });
    assert.equal(implicit.rootsExplicit, false);
    assert.equal(implicit.ompBinExplicit, false);
    assert.equal(implicit.sessionDirExplicit, false);

    const explicit = loadConfig({
      OMP_REMOTE_ADAPTER: "wsl",
      OMP_REMOTE_STATE_DIR: stateDir,
      OMP_REMOTE_TOKEN: "x".repeat(32),
      OMP_REMOTE_ROOTS: "/home/me/projects;/home/me/work",
      OMP_REMOTE_OMP: "/home/me/.local/bin/omp",
      OMP_REMOTE_SESSION_DIR: "\\\\wsl$\\Ubuntu\\home\\me\\.omp\\agent\\sessions",
    });
    assert.equal(explicit.rootsExplicit, true);
    assert.equal(explicit.ompBinExplicit, true);
    assert.equal(explicit.sessionDirExplicit, true);
  } finally {
    fs.rmSync(stateDir, { recursive: true, force: true });
  }
});
