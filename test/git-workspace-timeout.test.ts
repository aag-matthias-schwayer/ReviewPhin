import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { loadConfig } from "../src/config.js";
import { createLogger } from "../src/logger.js";
import type { GitHubClient } from "../src/platforms/github/client.js";
import { GitHubWorkspaceMaterializer } from "../src/platforms/github/workspace.js";
import type { GitLabClient } from "../src/platforms/gitlab/client.js";
import { WorkspaceMaterializer } from "../src/platforms/gitlab/workspace.js";

vi.mock("node:child_process", () => ({
  execFile: vi.fn(
    (
      _command: string,
      _args: string[],
      _options: unknown,
      callback: (error: Error) => void,
    ) => callback(new Error("git failed")),
  ),
}));

describe("Git workspace subprocess timeouts", () => {
  const tempRoots: string[] = [];

  afterEach(async () => {
    vi.clearAllMocks();
    await Promise.all(
      tempRoots
        .splice(0)
        .map((path) => rm(path, { recursive: true, force: true })),
    );
  });

  it.each([
    {
      label: "default config",
      gitTimeoutMs: loadConfig({}).gitTimeoutMs,
      timeout: 120_000,
    },
    {
      label: "custom config",
      gitTimeoutMs: loadConfig({ REVIEWPHIN_GIT_TIMEOUT_MS: "900000" })
        .gitTimeoutMs,
      timeout: 900_000,
    },
  ])(
    "passes the configured timeout to GitLab Git subprocesses ($label: $timeout)",
    async ({ gitTimeoutMs, timeout }) => {
      const workspaceRoot = await createTempRoot();
      const gitEnv = { TEST_GIT_AUTH: "gitlab" };
      const materializer = new WorkspaceMaterializer({
        workspaceRoot,
        gitTimeoutMs,
        logger: createLogger("silent"),
      });

      await expect(
        materializer.materialize({
          client: {
            getProject: async () => ({
              http_url_to_repo: "https://example.com/repo.git",
            }),
            buildGitAuthEnv: () => gitEnv,
            downloadRepositoryArchive: async () => {
              throw new Error("archive failed");
            },
            getRawFile: async () => {
              throw new Error("targeted files failed");
            },
          } as unknown as GitLabClient,
          jobId: "job",
          projectId: 1,
          codeReviewId: 2,
          baseSha: "base",
          headSha: "head",
          changes: [],
        }),
      ).rejects.toThrow("targeted files failed");

      expect(execFile).toHaveBeenCalledWith(
        "git",
        ["init"],
        {
          cwd: join(workspaceRoot, "job", "workspace"),
          env: gitEnv,
          windowsHide: true,
          timeout,
          maxBuffer: 10 * 1024 * 1024,
        },
        expect.any(Function),
      );
    },
  );

  it.each([
    {
      label: "default config",
      gitTimeoutMs: loadConfig({}).gitTimeoutMs,
      timeout: 120_000,
    },
    {
      label: "custom config",
      gitTimeoutMs: loadConfig({ REVIEWPHIN_GIT_TIMEOUT_MS: "900000" })
        .gitTimeoutMs,
      timeout: 900_000,
    },
  ])(
    "passes the configured timeout to GitHub Git subprocesses ($label: $timeout)",
    async ({ gitTimeoutMs, timeout }) => {
      const workspaceRoot = await createTempRoot();
      const gitEnv = { TEST_GIT_AUTH: "github" };
      const materializer = new GitHubWorkspaceMaterializer({
        workspaceRoot,
        gitTimeoutMs,
      });

      await expect(
        materializer.materialize({
          client: {
            buildGitAuthEnv: async () => gitEnv,
            downloadRepositoryArchive: async () => {
              throw new Error("archive failed");
            },
          } as unknown as GitHubClient,
          jobId: "job",
          repositoryFullName: "owner/repo",
          baseSha: "base",
          headSha: "head",
        }),
      ).rejects.toThrow("archive failed");

      expect(execFile).toHaveBeenCalledWith(
        "git",
        ["init"],
        {
          cwd: expect.stringMatching(/workspace$/),
          env: gitEnv,
          windowsHide: true,
          timeout,
          maxBuffer: 10 * 1024 * 1024,
        },
        expect.any(Function),
      );
    },
  );

  async function createTempRoot(): Promise<string> {
    const path = await mkdtemp(join(tmpdir(), "reviewphin-git-timeout-"));
    tempRoots.push(path);
    return path;
  }
});
