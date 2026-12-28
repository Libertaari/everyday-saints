// Expanded ES feed, based on the existing feed82 batch design.
// Keep each invocation below the Cloudflare Workers free-plan subrequest limit.
const batchSize = 20;
const cacheSeconds = 7200;
const channelIdPattern = /^UC[A-Za-z0-9_-]{22}$/;

export async function onRequestGet(context) {
  const apiKey = context.env.YOUTUBE_API_KEY;
  if (!apiKey) return json({ success: false, error: "Feed configuration unavailable." }, 500);

  const requestUrl = new URL(context.request.url);
  const batchText = requestUrl.searchParams.get("batch") ?? "0";
  if (!/^(0|[1-9]\d*)$/.test(batchText) || !Number.isSafeInteger(Number(batchText))) {
    return json({ success: false, error: "Invalid batch number." }, 400);
  }
  const batch = Number(batchText);
  const cacheUrl = new URL(requestUrl.pathname, requestUrl.origin);
  cacheUrl.searchParams.set("batch", String(batch));
  const cacheKey = new Request(cacheUrl);
  let stage = "registry";
  let upstreamStatus;

  try {
    const registry = await context.env.ASSETS.fetch(new URL("/youtube-sources.json", requestUrl));
    if (!registry.ok) throw new Error("Registry unavailable");
    const sources = await registry.json();
    if (!Array.isArray(sources)) throw new Error("Invalid registry");

    const youtubeSources = [...new Map(sources
      .filter(source => source?.type === "youtube" && channelIdPattern.test(source.channelId))
      .map(source => [source.channelId, source])).values()];
    const totalBatches = Math.ceil(youtubeSources.length / batchSize);
    if (!totalBatches) throw new Error("Empty registry");
    if (batch >= totalBatches) {
      return json({ success: false, error: "Batch out of range.", totalBatches }, 400);
    }

    stage = "cache";
    const cache = caches.default;
    const cached = await cache.match(cacheKey);
    if (cached) return cached;

    const selected = youtubeSources.slice(batch * batchSize, (batch + 1) * batchSize);
    const sourceMap = new Map(selected.map(source => [source.channelId, source]));
    const youtube = async (endpoint, params) => {
      const url = new URL("https://www.googleapis.com/youtube/v3/" + endpoint);
      url.search = new URLSearchParams(params).toString();
      const response = await fetch(url, {
        headers: {"X-Goog-Api-Key": apiKey},
        // Do not follow redirects, including on older Workers compatibility dates.
        redirect: "manual"
      });
      if (!response.ok) {
        upstreamStatus = response.status;
        throw new Error("YouTube request failed");
      }
      return (await response.json()).items || [];
    };

    stage = "channels";
    const channels = (await youtube("channels", {
      part: "snippet,contentDetails",
      id: selected.map(source => source.channelId).join(","),
      maxResults: String(batchSize)
    })).filter(channel => sourceMap.has(channel.id));

    stage = "playlistItems";
    const rawVideos = (await inGroups(channels, 5, async channel => {
      const playlistId = channel.contentDetails?.relatedPlaylists?.uploads;
      if (!playlistId) return [];
      const uploads = await youtube("playlistItems", {
        part: "snippet,contentDetails",
        playlistId,
        maxResults: "15"
      });
      return uploads.map(item => ({channel, item}));
    })).flat();

    const videoIds = [...new Set(rawVideos.map(({item}) =>
      item.contentDetails?.videoId || item.snippet?.resourceId?.videoId).filter(Boolean))];
    stage = "videos";
    const details = (await inGroups(chunks(videoIds, 50), 5, ids =>
      youtube("videos", {part: "contentDetails", id: ids.join(",")}))).flat();
    const durations = new Map(details.map(video => [
      video.id, formatDuration(video.contentDetails?.duration)
    ]));

    stage = "formatting";
    const unique = new Map();
    for (const {channel, item} of rawVideos) {
      const snippet = item.snippet || {};
      const videoId = item.contentDetails?.videoId || snippet.resourceId?.videoId;
      if (!videoId || unique.has(videoId)) continue;
      const source = sourceMap.get(channel.id);
      unique.set(videoId, {
        source: source.name || snippet.videoOwnerChannelTitle || channel.snippet?.title || "",
        type: "youtube",
        handle: source.handle || "",
        channelId: channel.id,
        title: snippet.title || "",
        description: snippet.description || "",
        published: item.contentDetails?.videoPublishedAt || snippet.publishedAt || "",
        videoId,
        thumbnail: snippet.thumbnails?.maxres?.url || snippet.thumbnails?.standard?.url ||
          snippet.thumbnails?.high?.url || snippet.thumbnails?.medium?.url ||
          snippet.thumbnails?.default?.url || "",
        duration: durations.get(videoId) || "",
        url: "https://www.youtube.com/watch?v=" + videoId,
        rss: source.rss || ""
      });
    }
    const videos = [...unique.values()].sort((a,b) => new Date(b.published) - new Date(a.published));
    const result = json({
      success: true,
      registrySourceCount: sources.length,
      youtubeSourceCount: selected.length,
      totalYoutubeSourceCount: youtubeSources.length,
      batch,
      totalBatches,
      returnedChannelCount: channels.length,
      videoCount: videos.length,
      videos
    }, 200, {"Cache-Control": "public, max-age=" + cacheSeconds});

    stage = "cache";
    try { await cache.put(cacheKey, result.clone()); }
    catch { /* A cache write failure should not discard a successful feed. */ }
    return result;
  } catch {
    // Never expose keys, upstream payloads, exception messages, or request URLs.
    return json({success: false, error: "Feed request failed.", detail: stage,
      ...(Number.isInteger(upstreamStatus) ? {status: upstreamStatus} : {})}, 500);
  }
}

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status, headers: {"Content-Type": "application/json", ...headers}
  });
}
function chunks(array, size) {
  const result = [];
  for (let i = 0; i < array.length; i += size) result.push(array.slice(i, i + size));
  return result;
}
async function inGroups(items, size, fn) {
  const result = [];
  for (const group of chunks(items, size)) result.push(...await Promise.all(group.map(fn)));
  return result;
}
function formatDuration(value) {
  if (!value) return "";
  const match = value.match(/^P(?:(\d+)D)?T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/);
  if (!match) return value;
  const hours = Number(match[1] || 0) * 24 + Number(match[2] || 0);
  const minutes = Number(match[3] || 0);
  const seconds = Number(match[4] || 0);
  return [hours && hours + "h", minutes && minutes + "m",
    (seconds || (!hours && !minutes)) ? seconds + "s" : ""].filter(Boolean).join(" ");
}
