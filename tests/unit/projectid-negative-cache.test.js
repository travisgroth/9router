// Guards: onboardUser must not retry a terminal "done, no project" response, and a
// failed lookup must be cached so chat.js does not replay it on every request.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  getProjectIdForConnection,
  invalidateProjectId,
  removeConnection,
} from "../../open-sse/services/projectId.js";

const CONN = "conn-negative-cache";

function jsonResponse(body) {
  return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) };
}

// loadCodeAssist finds no project; onboardUser completes with done:true and no project.
function mockNoProjectAccount() {
  return vi.fn(async (url) => {
    if (String(url).includes(":loadCodeAssist")) {
      return jsonResponse({ allowedTiers: [{ id: "standard-tier", isDefault: true }] });
    }
    if (String(url).includes(":onboardUser")) {
      return jsonResponse({ done: true, response: {} });
    }
    throw new Error(`unexpected url ${url}`);
  });
}

describe("projectId negative caching", () => {
  let originalFetch;

  beforeEach(() => {
    originalFetch = globalThis.fetch;
    removeConnection(CONN);
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    removeConnection(CONN);
  });

  it("does not retry onboardUser when it completes with no project", async () => {
    const fetchMock = mockNoProjectAccount();
    globalThis.fetch = fetchMock;

    const result = await getProjectIdForConnection(CONN, "token", "antigravity");

    expect(result).toBeNull();
    const onboardCalls = fetchMock.mock.calls.filter(([url]) => String(url).includes(":onboardUser"));
    // Terminal outcome — exactly one attempt, not the 5-attempt retry loop.
    expect(onboardCalls).toHaveLength(1);
  });

  it("caches the miss so repeat lookups do not re-hit the network", async () => {
    const fetchMock = mockNoProjectAccount();
    globalThis.fetch = fetchMock;

    expect(await getProjectIdForConnection(CONN, "token", "antigravity")).toBeNull();
    const callsAfterFirst = fetchMock.mock.calls.length;

    expect(await getProjectIdForConnection(CONN, "token", "antigravity")).toBeNull();
    expect(await getProjectIdForConnection(CONN, "token", "antigravity")).toBeNull();

    expect(fetchMock.mock.calls).toHaveLength(callsAfterFirst);
  });

  it("invalidateProjectId clears a cached miss so a later lookup retries", async () => {
    globalThis.fetch = mockNoProjectAccount();
    expect(await getProjectIdForConnection(CONN, "token", "antigravity")).toBeNull();

    invalidateProjectId(CONN);

    const successMock = vi.fn(async (url) => {
      if (String(url).includes(":loadCodeAssist")) {
        return jsonResponse({ cloudaicompanionProject: "real-project-42" });
      }
      throw new Error(`unexpected url ${url}`);
    });
    globalThis.fetch = successMock;

    expect(await getProjectIdForConnection(CONN, "token", "antigravity")).toBe("real-project-42");
  });

  it("still caches and returns a real project id", async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ cloudaicompanionProject: { id: "proj-7" } }));
    globalThis.fetch = fetchMock;

    expect(await getProjectIdForConnection(CONN, "token", "antigravity")).toBe("proj-7");
    expect(await getProjectIdForConnection(CONN, "token", "antigravity")).toBe("proj-7");
    expect(fetchMock.mock.calls).toHaveLength(1);
  });
});
