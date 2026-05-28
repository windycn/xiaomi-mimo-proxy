#!/usr/bin/env node

"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const root = path.resolve(__dirname, "..");
const releaseDir = path.join(root, "release");
const entry = path.join(root, "src", "mimo-proxy-service.cjs");
const pkgVersion = "6.20.0";

const TARGETS = {
  "mac-arm64": {
    pkgTarget: "node22-macos-arm64",
    dir: "mimo-proxy-mac-arm64",
    exe: "mimo-proxy",
    startScript: "start-macos.command",
  },
  "mac-x64": {
    pkgTarget: "node22-macos-x64",
    dir: "mimo-proxy-mac-x64",
    exe: "mimo-proxy",
    startScript: "start-macos.command",
  },
  "win-x64": {
    pkgTarget: "node22-win-x64",
    dir: "mimo-proxy-win-x64",
    exe: "mimo-proxy.exe",
    startScript: "start-windows.bat",
  },
};

const GROUPS = {
  mac: ["mac-arm64", "mac-x64"],
  win: ["win-x64"],
  all: ["mac-arm64", "mac-x64", "win-x64"],
};

function main() {
  const group = process.argv[2] || "all";
  const targetKeys = GROUPS[group] || [group].filter((key) => TARGETS[key]);
  if (targetKeys.length === 0) {
    console.error(`Unknown package target: ${group}`);
    console.error(`Use one of: ${Object.keys(GROUPS).join(", ")}, ${Object.keys(TARGETS).join(", ")}`);
    process.exit(1);
  }

  fs.mkdirSync(releaseDir, { recursive: true });
  for (const key of targetKeys) {
    packageTarget(key, TARGETS[key]);
  }
  console.log(`\nDone. Release folders are in ${releaseDir}`);
}

function packageTarget(key, target) {
  const outDir = path.join(releaseDir, target.dir);
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });

  const outFile = path.join(outDir, target.exe);
  const pkg = pkgCommand();
  const args = [
    ...pkg.prefixArgs,
    entry,
    "--targets",
    target.pkgTarget,
    "--output",
    outFile,
    "--compress",
    "GZip",
    "--no-bytecode",
    "--public",
  ];

  console.log(`\nPackaging ${key} (${target.pkgTarget})...`);
  const result = spawnSync(pkg.command, args, { cwd: root, stdio: "inherit" });
  if (result.status !== 0) {
    process.exit(result.status || 1);
  }

  copyReleaseFiles(outDir, target);
  if (target.exe === "mimo-proxy" || target.startScript.endsWith(".command")) {
    fs.chmodSync(outFile, 0o755);
    fs.chmodSync(path.join(outDir, target.startScript), 0o755);
  }
}

function pkgCommand() {
  const localPkg = path.join(
    root,
    "node_modules",
    ".bin",
    process.platform === "win32" ? "pkg.cmd" : "pkg",
  );
  if (fs.existsSync(localPkg)) {
    return { command: localPkg, prefixArgs: [] };
  }
  return {
    command: process.platform === "win32" ? "npx.cmd" : "npx",
    prefixArgs: ["--yes", `@yao-pkg/pkg@${pkgVersion}`],
  };
}

function copyReleaseFiles(outDir, target) {
  fs.copyFileSync(
    path.join(root, "mimo-proxy.config.example.json"),
    path.join(outDir, "mimo-proxy.config.json"),
  );
  fs.copyFileSync(path.join(root, "README.md"), path.join(outDir, "README.md"));
  fs.copyFileSync(path.join(root, "README.zh-CN.md"), path.join(outDir, "README.zh-CN.md"));
  fs.copyFileSync(path.join(root, "USAGE.zh-CN.md"), path.join(outDir, "USAGE.zh-CN.md"));
  fs.copyFileSync(path.join(root, "LICENSE"), path.join(outDir, "LICENSE"));
  fs.copyFileSync(
    path.join(root, "scripts", target.startScript),
    path.join(outDir, target.startScript),
  );
}

main();
