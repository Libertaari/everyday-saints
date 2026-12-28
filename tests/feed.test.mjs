// Run with Node 22.7+ using node --test tests/feed.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { onRequestGet } from "../functions/feed.js";

const key = "fictitious-feed-test-key";
const sensitive = "https://private.invalid/?key=" + key + " private-stack";
const source = {
  type: "youtube", name: "Registry", channelId: "c", handle: "@demo", rss: "rss"
};
const fixtures = {
  registry: [source, {type: "blog"}, {type: "youtube"}],
  channels: {items: [{
    id: "c", contentDetails: {relatedPlaylists: {uploads: "uploads"}}
  }]},
  playlistItems: {items: [{
    snippet: {title: "Example", publishedAt: "2025-01-01"},
    contentDetails: {videoId: "v"}
  }]},
  videos: {items: [{id: "v", contentDetails: {duration: "PT1M5S"}}]}
};

async function run(t, overrides = {}, token = key) {
  const calls = [];
  const logs = [];
  for (const name of ["log", "error", "warn", "info", "debug", "trace"]) {
    t.mock.method(console, name, (...args) => logs.push(args));
  }
  const reply = stage => overrides[stage]?.() ?? Response.json(fixtures[stage]);
  t.mock.method(globalThis, "fetch", async (url, options) => {
    calls.push({url: new URL(url), options});
    return reply(new URL(url).pathname.split("/").pop());
  });
  let registry;
  const response = await onRequestGet({
    request: new Request("https://esaints.org/feed?ignored=true"),
    env: {
      YOUTUBE_API_KEY: token,
      ASSETS: {fetch(url) { registry = String(url); return reply("registry"); }}
    }
  });
  assert.equal(logs.length, 0);
  assert.equal(response.headers.get("content-type"), "application/json");
  assert.equal(response.headers.get("cache-control"), null);
  const body = await response.json();
  assert.doesNotMatch(JSON.stringify(body), /fictitious|private|googleapis|YOUTUBE_API_KEY|stack/i);
  if (token) assert.equal(registry, "https://esaints.org/20sources.json");
  for (const {url, options} of calls) {
    assert.equal(url.origin, "https://www.googleapis.com");
    assert.ok(!url.href.includes(key) && !url.searchParams.has("key"));
    assert.deepEqual(options, {headers: {"X-Goog-Api-Key": key}, redirect: "manual"});
  }
  return {body, status: response.status, calls};
}

test("registry filtering, header authentication and feed contract", async t => {
  const {body, status, calls} = await run(t);
  assert.equal(status, 200);
  assert.deepEqual(calls.map(c => c.url.pathname + c.url.search), [
    "/youtube/v3/channels?part=snippet,contentDetails&id=c",
    "/youtube/v3/playlistItems?part=snippet,contentDetails&playlistId=uploads&maxResults=15",
    "/youtube/v3/videos?part=contentDetails&id=v"
  ]);
  assert.deepEqual(body, {
    success: true, registrySourceCount: 3, youtubeSourceCount: 1,
    returnedChannelCount: 1, videoCount: 1,
    videos: [{type: "youtube", channelId: "c", handle: "@demo", rss: "rss", source: source.name, title: "Example",
      description: "", published: "2025-01-01", videoId: "v", thumbnail: "",
      duration: "1m 5s", url: "https://www.youtube.com/watch?v=v"}]
  });
});

test("empty playlist skips video details", async t => {
  const {body, calls} = await run(t, {playlistItems: () => Response.json({items: []})});
  assert.equal(calls.length, 2);
  assert.equal(body.success, true);
  assert.deepEqual(body.videos, []);
});

test("missing binding fails before upstream requests", async t => {
  const {status, calls, body} = await run(t, {}, "");
  assert.equal(status, 500);
  assert.equal(calls.length, 0);
  assert.equal(body.success, false);
});

for (const stage of Object.keys(fixtures)) {
  test(stage + " HTTP error discards upstream content", async t => {
    const {body, status} = await run(t, {
      [stage]: () => Response.json({error: sensitive, stack: sensitive}, {status: 403})
    });
    assert.equal(status, stage === "channels" ? 403 : 500);
    assert.equal(body.success, false);
    assert.equal(body.youtube, undefined);
  });

  for (const [kind, fail] of Object.entries({
    transport: () => { throw new Error(sensitive); },
    parsing: () => new Response(sensitive)
  })) {
    test(stage + " sanitizes " + kind + " errors", async t => {
      const {body, status} = await run(t, {[stage]: fail});
      assert.equal(status, 500);
      assert.deepEqual(body, {success: false, error: "Feed request failed.", detail: stage});
    });
  }
}


test("manual redirects are rejected without following Location or exposing credentials", async t => {
  const {body,status,calls}=await run(t,{channels:()=>new Response(null,{status:302,headers:{Location:sensitive}})});
  assert.equal(status,502);
  assert.equal(body.success,false);
  assert.equal(body.status,302);
  assert.equal(calls.length,1);
});
