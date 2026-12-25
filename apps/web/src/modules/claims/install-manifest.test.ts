/**
 * Tests for the per-branch web app manifest and the branch cookie that lets the status page link it.
 *
 * Module:   claims
 * Serves:   FR-07, FR-12, AT-03 (no hint whether a branch exists) · ADR-0007 §6 (the Home Screen app opens on the branch
 *           entry page) · slice 06b item 6 (owner decision, 2026-12-24)
 */
import { describe, expect, it } from "vitest";
import { MESSAGES } from "../shared";
import { branchEntryPath, branchManifestPath, buildBranchManifest } from "./install-manifest";

const BRANCH = "20000000-0000-4000-8000-000000000001";

describe("ADR-0007 §6 the Home Screen app opens on the branch entry page", () => {
  it("starts on /b/<branch> as an app of its own that also covers /order", () => {
    const manifest = buildBranchManifest(BRANCH, "en");
    expect(manifest).toMatchObject({ start_url: `/b/${BRANCH}`, scope: "/", display: "standalone", lang: "en", dir: "ltr" });
    expect(manifest?.name).toBe(MESSAGES.en["app.name"]);
  });

  it("FR-18 Arabic is right-to-left", () => {
    expect(buildBranchManifest(BRANCH, "ar")).toMatchObject({ lang: "ar", dir: "rtl" });
  });

  it("FR-13 the way back from /order leads to the same page the app opens on", () => {
    expect(branchEntryPath(BRANCH)).toBe(`/b/${BRANCH}`);
    expect(buildBranchManifest(BRANCH, "en")?.start_url).toBe(branchEntryPath(BRANCH));
  });

  it("links the manifest and the way back only for a well-formed branch id (the cookie is customer-controlled)", () => {
    expect(branchManifestPath(BRANCH)).toBe(`/b/${BRANCH}/manifest.webmanifest`);
    for (const bad of [null, undefined, "", "../../evil", "//evil.test", `${BRANCH}/x`, "<script>"]) {
      expect(branchManifestPath(bad), String(bad)).toBeNull();
      expect(branchEntryPath(bad), String(bad)).toBeNull();
      expect(buildBranchManifest(bad ?? "", "en"), String(bad)).toBeNull();
    }
  });
});
