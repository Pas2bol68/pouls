import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { closeOrphans } from "../src/sessions";
import { batch, DAY0, ingest, rows } from "./helpers";

describe("closeOrphans", () => {
  it("closes orphan sessions at last heartbeat", async () => {
    const now = DAY0 + 3600;
    await ingest(batch([{ t: "start", u: 1, ts: now - 1200, new: true }, { t: "hb", ts: now - 600, players: 1 }]));
    expect(await closeOrphans(env, now)).toBe(1);
    expect(await rows("SELECT end_ts FROM sessions")).toEqual([{ end_ts: now - 600 }]);
  });

  it("keeps live sessions open", async () => {
    const now = DAY0 + 3600;
    await ingest(batch([{ t: "start", u: 1, ts: now - 1200, new: true }, { t: "hb", ts: now - 30, players: 1 }]));
    expect(await closeOrphans(env, now)).toBe(0);
    expect(await rows("SELECT end_ts FROM sessions")).toEqual([{ end_ts: null }]);
  });
});
