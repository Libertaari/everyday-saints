import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import vm from "node:vm";
import {onRequestGet} from "../functions/feed-expanded.js";

const registry = JSON.parse(await fs.readFile(new URL("../youtube-sources.json", import.meta.url), "utf8"));
const ids = registry.map(s => s.channelId);
const token = "mock-only-token";

test("registry schema, count, unique IDs and RSS URLs", () => {
  assert.equal(registry.length, 198);
  assert.equal(new Set(ids).size, 198);
  assert.equal(new Set(registry.map(s => s.handle.toLowerCase())).size, 198);
  for (const s of registry) {
    assert.deepEqual(Object.keys(s), ["name", "type", "handle", "channelId", "rss"]);
    assert.match(s.channelId, /^UC[A-Za-z0-9_-]{22}$/);
    assert.equal(s.type, "youtube");
    assert.ok(s.name.trim() && s.handle.startsWith("@"));
    assert.equal(s.rss, "https://www.youtube.com/feeds/videos.xml?channel_id=" + s.channelId);
  }
});

function setup(t, {fail = false, secret = token, empty = false, redirect = false} = {}) {
  const cache = new Map();
  const calls = [];
  let inFlight = 0, maxInFlight = 0;
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    assert.equal(url.origin, "https://www.googleapis.com");
    assert.equal(url.searchParams.has("key"), false);
    assert.equal(opts.headers["X-Goog-Api-Key"], token);
    assert.equal(opts.redirect, "manual");
    calls.push(url);
    inFlight++;
    maxInFlight = Math.max(maxInFlight, inFlight);
    await new Promise(r => setImmediate(r));
    inFlight--;
    if (redirect) return new Response(null, {status: 302, headers: {Location: "https://private.invalid/" + token}});
    if (fail) return new Response("upstream secret " + token, {status: 403});
    const endpoint = url.pathname.split("/").at(-1);
    if (endpoint === "channels") return Response.json({
      items: url.searchParams.get("id").split(",").map(id => ({
        id, contentDetails: {relatedPlaylists: {uploads: "UU" + id.slice(2)}}
      }))
    });
    if (endpoint === "playlistItems") return Response.json({
      items: empty ? [] : Array.from({length: 15}, (_, i) => ({
        contentDetails: {videoId: url.searchParams.get("playlistId") + "_" + i,
          videoPublishedAt: "2026-12-" + String(i + 1).padStart(2, "0")},
        snippet: {title: "Example", description: "Example video"}
      }))
    });
    if (endpoint === "videos") {
      const ids = url.searchParams.get("id").split(",");
      assert.ok(ids.length <= 50);
      return Response.json({items: ids.map(id => ({id, contentDetails: {duration: "PT1M5S"}}))});
    }
    throw new Error("Unexpected upstream request");
  });
  globalThis.caches = {default: {
    async match(key) {return cache.get(key.url)?.clone()},
    async put(key, response) {cache.set(key.url, response.clone())}
  }};
  const run = batch => onRequestGet({
    request: new Request("https://example.test/feed-expanded?batch=" + batch),
    env: {YOUTUBE_API_KEY: secret, ASSETS: {fetch(url) {
      assert.equal(url.pathname, "/youtube-sources.json");
      return Response.json(registry);
    }}}
  });
  return {run, calls, get maxInFlight() {return maxInFlight}};
}

test("all ten batches cover every channel, max 27 upstream calls per batch, normalized feed and cache", async t => {
  const fixture = setup(t);
  let all = [];
  for (let batch = 0; batch < 10; batch++) {
    const start = fixture.calls.length;
    const response = await fixture.run(batch);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "public, max-age=7200");
    const body = await response.json();
    assert.equal(body.totalBatches, 10);
    assert.equal(body.registrySourceCount, 198);
    assert.equal(body.totalYoutubeSourceCount, 198);
    assert.equal(body.returnedChannelCount, batch < 9 ? 20 : 18);
    assert.equal(body.videoCount, body.returnedChannelCount * 15);
    assert.equal(body.videos[0].duration, "1m 5s");
    assert.ok(body.videos.every((v, i, a) => !i || v.published <= a[i-1].published));
    assert.ok(fixture.calls.length - start <= 27);
    all.push(...body.videos);
    const before = fixture.calls.length;
    const cached = await fixture.run(batch);
    assert.equal((await cached.json()).videoCount, body.videoCount);
    assert.equal(fixture.calls.length, before);
  }
  assert.equal(all.length, 2970);
  assert.equal(new Set(all.map(v => v.channelId)).size, 198);
  assert.ok(fixture.maxInFlight <= 5);
  assert.equal((await fixture.run(10)).status, 400);
  assert.equal((await fixture.run("-1")).status, 400);
  assert.equal((await fixture.run("1.5")).status, 400);
});

test("missing key and upstream failure are safe and do not expose secret", async t => {
  const fixture = setup(t, {fail: true});
  const response = await fixture.run(0);
  assert.equal(response.status, 500);
  assert.doesNotMatch(await response.text(), /mock-only-token|upstream secret|googleapis/i);
});
test("missing key short circuits upstream work", async t => {
  const fixture = setup(t, {secret: ""});
  const response = await fixture.run(0);
  assert.equal(response.status, 500);
  assert.equal(fixture.calls.length, 0);
});
test("empty playlists skip duration requests", async t => {
  const fixture = setup(t, {empty: true});
  const body = await (await fixture.run(0)).json();
  assert.equal(body.success, true);
  assert.equal(body.videoCount, 0);
  assert.ok(!fixture.calls.some(c => c.pathname.endsWith("/videos")));
});

const homepage = await fs.readFile(new URL("../index.html", import.meta.url), "utf8");
const loader = homepage.slice(homepage.indexOf("async function loadFeed()"), homepage.indexOf("// 08. FEED CARD RENDERING"));
const extracted = loader.slice(0, loader.lastIndexOf("//##################################################################"));
test("homepage combines all batches in chronological order, deduplicates and shows partial availability", async () => {
  const requested = [];
  const notices = [];
  const feed = {prepend: x => notices.push(x.textContent)};
  const context = vm.createContext({
    document: {getElementById: () => feed, createElement: () => ({setAttribute(){}})},
    fetch: async url => {
      if (url === "/youtube-sources.json") return Response.json(registry);
      const batch = Number(url.split("=")[1]);
      requested.push(batch);
      if (batch === 0) return new Response("", {status: 500});
      return Response.json({success:true, videos:[
        {videoId:"id"+batch, published:"2026-12-"+String(batch+1).padStart(2,"0"),description:"ok"},
        {videoId:"duplicate", published:"2026-12-01", description:"ok"}
      ], youtubeSourceCount: 20, returnedChannelCount: 20});
    },
    cleanRSSText: s => s,
    renderFeed: items => {context.rendered = items},
    console, allFeedItems: [], activeFeedItems: [], displayedCount: 30
  });
  await vm.runInContext(extracted + "\nloadFeed();", context);
  assert.deepEqual(requested, [0,1,2,3,4,5,6,7,8,9]);
  assert.equal(context.allFeedItems.length, 10);
  assert.equal(context.allFeedItems[0].videoId, "id9");
  assert.equal(context.allFeedItems.at(-1).videoId, "duplicate");
  assert.equal(notices.length, 1);
  assert.equal(context.rendered.length, 10);
});


test("manual redirects are rejected on the first call and do not expose the destination", async t => {
  const fixture=setup(t,{redirect:true});
  const response=await fixture.run(0);
  assert.equal(response.status,500);
  const body=await response.json();
  assert.deepEqual(body,{success:false,error:"Feed request failed.",detail:"channels",status:302});
  assert.equal(fixture.calls.length,1);
  assert.doesNotMatch(JSON.stringify(body),/private\.invalid|mock-only-token/);
});
