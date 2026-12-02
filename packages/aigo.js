/*
 * 爱果短剧 (aigo.me) — Conflux 扩展包
 * 逆向来源：AigoDrama 1.0.1 IPA（WKWebView 壳）→ 站点 /api/ui/* JSON API
 * 覆盖：widget / search / list / detail / playback
 */

var VERSION = "1.4.3";
var DEFAULT_BASE = "https://aigo.me";
var PAGE_SIZE = 42;

var UA_IOS =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";

/* ---------------- 基础工具 ---------------- */

function fail(code, message, retryable) {
  var payload = { code: code, message: message, retryable: !!retryable };
  if (typeof ExtensionError === "function") throw new ExtensionError(payload);
  var e = new Error(message);
  e.code = code;
  e.retryable = !!retryable;
  throw e;
}

function baseOf(ctx) {
  var b = "";
  try {
    b = (ctx && ctx.settings && ctx.settings.apiBase) || "";
  } catch (e) {
    b = "";
  }
  b = String(b || "").trim().replace(/\/+$/, "");
  return b || DEFAULT_BASE;
}

function unwrap(res) {
  if (!res) return null;
  var d = res.data;
  if (typeof d === "string") {
    try {
      d = JSON.parse(d);
    } catch (e) {
      return null;
    }
  }
  return d && typeof d === "object" ? d : null;
}

function check(res, allow404) {
  var st = res && typeof res.status === "number" ? res.status : 0;
  if (st === 404 && allow404) return null;
  if (st === 429) fail("rate_limited", "爱果短剧请求过于频繁，稍后再试", true);
  if (st < 200 || st >= 300) {
    var body = unwrap(res);
    var code = (body && (body.error || body.code)) || "";
    fail("unavailable", "爱果短剧接口异常 HTTP " + st + (code ? " · " + code : ""), true);
  }
  return unwrap(res);
}

/* Cookie 归一化：粘贴整段也好、只贴 session 值也好，都能用。
 * 站点实测：只要 juku_session 就能看全片；juku_viewer_* 只用于匿名观看记录。 */
function cookieOf(ctx) {
  var raw = "";
  try {
    raw = (ctx && ctx.settings && ctx.settings.cookie) || "";
  } catch (e) {
    raw = "";
  }
  var c = String(raw)
    .replace(/^\s*cookie\s*:\s*/i, "")
    .replace(/[\r\n\t]+/g, "; ")
    .replace(/\s*;\s*/g, "; ")
    .replace(/;{2,}/g, ";")
    .replace(/^[;\s]+|[;\s]+$/g, "")
    .trim();
  if (!c) return "";
  if (c.indexOf("=") < 0) c = "juku_session=" + c;
  return c;
}

/* 统一请求头：匿名可浏览，每部剧仅第 1 集可匿名取流；带 juku_session 后可看全片。 */
function headersFor(ctx, accept) {
  var h = {
    "User-Agent": UA_IOS,
    Accept: accept || "application/json",
  };
  var base = baseOf(ctx);
  h.Referer = base + "/";
  var c = cookieOf(ctx);
  if (c && base.toLowerCase() === DEFAULT_BASE) h.Cookie = c;
  return h;
}

/* 真机已验证两参 options 能传 Cookie。只在响应明确报请求形态错误时兼容三参。 */
var playPostMode = 1;

/* 只记录当前 sources 调用内的计时和次数；不发请求、不落 Cookie 或播放 URL。 */
function startupLog(ctx, trace, event) {
  var text = "[aigo-startup] " + JSON.stringify({
    event: event,
    totalMs: Date.now() - trace.start,
    catalogMs: trace.catalogMs,
    postMs: trace.postMs,
    requests: trace.requests,
  });
  try {
    if (typeof console !== "undefined" && typeof console.info === "function") console.info(text);
    else if (ctx && ctx.console && typeof ctx.console.info === "function") ctx.console.info(text);
  } catch (ignored) {}
}

async function apiGet(ctx, path, query, opts) {
  opts = opts || {};
  var base = baseOf(ctx);
  var res = await ctx.http.get(base + path, {
    headers: headersFor(ctx),
    query: query || undefined,
    timeoutMs: opts.timeoutMs || 15000,
    cacheTtlSeconds: opts.cacheTtlSeconds,
  });
  return check(res, opts.allow404);
}

/* 两参优先；只为明确 INVALID_REQUEST 兼容一次三参，不在 401 后试探身份。 */
async function apiPost(ctx, path, body, opts) {
  opts = opts || {};
  var headers = headersFor(ctx);
  headers["Content-Type"] = "application/json";
  var payload = body == null ? "{}" : body;
  var mode = opts.mode == null ? playPostMode : opts.mode;
  var options = { headers: headers, timeoutMs: opts.timeoutMs || 15000 };
  var url = baseOf(ctx) + path;
  async function send(m) {
    if (opts.trace) opts.trace.requests++;
    if (m === 1) return await ctx.http.post(url, {
      body: payload, headers: headers, timeoutMs: options.timeoutMs,
    });
    return await ctx.http.post(url, payload, options);
  }
  var res = await send(mode);
  if (isInvalidRequest(res)) {
    var other = mode === 1 ? 0 : 1;
    res = await send(other);
    if (res && res.status === 200) playPostMode = other;
  }
  return res;
}

function isInvalidRequest(res) {
  if (!res || (res.status !== 400 && res.status !== 422)) return false;
  var d = res.data;
  var text = typeof d === "string" ? d : JSON.stringify(d || "");
  return /INVALID_REQUEST|PLAYBACK_INVALID/i.test(text);
}

function pageNumber(v) {
  if (v && typeof v === "object" && typeof v.page === "number") return v.page;
  var n = parseInt(v, 10);
  return n > 0 ? n : 1;
}

function clean(s) {
  return String(s == null ? "" : s).replace(/\s+/g, " ").trim();
}

function trimText(s, max) {
  var t = clean(s);
  if (max && t.length > max) t = t.slice(0, max - 1) + "…";
  return t;
}

/* ---------------- 数据映射 ---------------- */

function coverOf(d) {
  return d.coverUrl || d.coverThumbUrl || "";
}

function thumbOf(d) {
  return d.coverThumbUrl || d.coverUrl || "";
}

function toListItem(d) {
  if (!d || !d.id) return null;
  var poster = coverOf(d);
  var thumb = thumbOf(d);
  var item = {
    ref: { source: "custom", id: String(d.id), mediaType: "tv" },
    title: clean(d.title) || "未命名",
  };
  if (poster || thumb) {
    item.images = { poster: poster || thumb, cover: thumb || poster, backdrop: poster || thumb };
  }
  var sub = [];
  var cnt = parseInt(d.episodeCount, 10) || 0;
  if (cnt > 0) sub.push("全 " + cnt + " 集");
  if (d.category) sub.push(clean(d.category));
  if (sub.length) item.subtitle = sub.join(" · ");
  if (d.description) item.overview = trimText(d.description, 120);
  if (typeof d.averageRating === "number" && d.averageRating > 0) {
    item.rating = Math.round(d.averageRating * 10) / 10;
  }
  if (Array.isArray(d.tags) && d.tags.length) {
    item.genre = d.tags
      .slice(0, 3)
      .map(function (t) { return clean(t && t.name); })
      .filter(Boolean)
      .join(" · ");
  }
  if (d.updatedAt) item.releaseDate = String(d.updatedAt).slice(0, 10);
  return item;
}

function mapArray(arr) {
  var out = { items: [] };
  if (!Array.isArray(arr)) return out;
  for (var i = 0; i < arr.length; i++) {
    var li = toListItem(arr[i]);
    if (li) out.items.push(li);
  }
  return out;
}

function mapList(json) {
  var out = { items: [] };
  var data = (json && json.data) || [];
  if (!Array.isArray(data)) data = [];
  for (var i = 0; i < data.length; i++) {
    var li = toListItem(data[i]);
    if (li) out.items.push(li);
  }
  /* 站点把分页字段平铺在顶层：{data, page, pageSize, total, totalPages}，不是 {data, meta} */
  var meta = (json && json.meta) || (json && json.pagination) || (json && json.page ? json : {});
  var cur = parseInt(meta.page, 10) || 1;
  var pages = parseInt(meta.totalPages, 10) || 0;
  if (pages > cur && out.items.length) {
    out.next = { type: "page", page: cur + 1 };
  }
  return out;
}

/* ---------------- 列表 / 详情 / 播放 核心 ---------------- */

/* 列表顶部分段：首页推荐 + 站内分类 + 热门题材（按站点真实标签名匹配，站方改名或删标签不会坏） */
var TAB_TAGS = [
  ["都市", "现代都市"],
  ["古装", "古装传奇"],
  ["仙侠", "仙侠玄幻"],
  ["修仙", "修仙"],
  ["奇幻", "奇幻脑洞"],
  ["穿越", "穿越重生"],
  ["甜宠", "甜宠"],
  ["复仇", "复仇逆袭"],
  ["悬疑", "悬疑"],
  ["科幻", "科幻末世"],
];

async function fetchList(ctx, opts, page) {
  var p = pageNumber(page);
  var params = {
    page: p,
    pageSize: opts.pageSize || PAGE_SIZE,
  };
  if (opts.q) params.q = opts.q;
  if (opts.categoryId) params.categoryId = opts.categoryId;
  if (opts.tagId) params.tagId = opts.tagId;
  if (opts.sort && opts.sort !== "heat") params.sort = opts.sort;
  var json = await apiGet(ctx, "/api/ui/catalog/dramas", params, {
    cacheTtlSeconds: opts.cacheTtlSeconds == null ? 300 : opts.cacheTtlSeconds,
  });
  return mapList(json);
}

function parseRefId(raw) {
  var id = String(raw || "");
  var m = /^list:([^:]+)(?::(.*))?$/.exec(id);
  if (!m) return { kind: "drama", id: id };
  return { kind: m[1], value: m[2] || "" };
}

var epCache = {};

async function fetchEpisodes(ctx, dramaId, ttl, trace) {
  var key = String(dramaId);
  var now = Date.now();
  var hit = epCache[key];
  if (hit && now - hit.at < 300000) return hit.eps;
  if (trace) trace.requests++;
  var json = await apiGet(
    ctx,
    "/api/ui/catalog/dramas/" + encodeURIComponent(dramaId) + "/episodes",
    null,
    { cacheTtlSeconds: ttl == null ? 300 : ttl }
  );
  var data = (json && json.data) || [];
  data = Array.isArray(data) ? data : [];
  if (data.length) epCache[key] = { eps: data, at: now };
  return data;
}

function normalizeEpisode(row, fallback) {
  var n = parseInt(row && row.episodeNumber, 10);
  if (!(n > 0)) n = fallback;
  return n;
}

/* 模块级集号记忆：App 打开播放器常显式传 episode=1，用它兜底真实选集 */
var lastEpisode = {};

function rememberEp(dramaId, ep) {
  if (!dramaId || !(ep > 0)) return;
  lastEpisode[String(dramaId)] = ep;
}

function recallEp(dramaId) {
  return lastEpisode[String(dramaId)] || 0;
}

async function createPlayback(ctx, dramaId, epNum, knownEpId, trace) {
  var t0 = Date.now();
  var eps = knownEpId ? [] : await fetchEpisodes(ctx, dramaId, 60, trace);
  trace.catalogMs = Date.now() - t0;
  var target = knownEpId ? { id: knownEpId } : null;
  if (!eps.length && !target) return null;
  for (var i = 0; target === null && i < eps.length; i++) {
    if (normalizeEpisode(eps[i], i + 1) === epNum) {
      target = eps[i];
      break;
    }
  }
  if (!target || !target.id) return null;

  var path = "/api/ui/episodes/" + encodeURIComponent(target.id) + "/playback";
  var tPost = Date.now();
  var res;
  try { res = await apiPost(ctx, path, "{}", { timeoutMs: 12000, mode: playPostMode, trace: trace }); }
  finally { trace.postMs = Date.now() - tPost; }
  var lastCode = res && res.status;
  if (lastCode === 401) {
    fail("invalid_params", "第 " + epNum + " 集需要有效登录，请检查扩展登录设置（HTTP 401）", false);
  } else if (lastCode === 402 || lastCode === 403) {
    fail("not_found", "当前账号没有第 " + epNum + " 集的可用播放资源（HTTP " + lastCode + "）", false);
  } else if (lastCode !== 200) {
    if (lastCode === 429) fail("rate_limited", "取流过于频繁，稍后再试", true);
    var b2 = unwrap(res);
    fail("unavailable", "取流失败 HTTP " + lastCode + (b2 && b2.error ? " · " + b2.error : ""), true);
  }

  var st = lastCode || 0;
  var body = unwrap(res);
  if (st < 200 || st >= 300 || !body) {
    fail("unavailable", "取流返回空 HTTP " + st, true);
  }
  var url = body.playUrl || body.playURL || "";
  if (!/^https?:\/\//i.test(url)) return null;
  return {
    episode: target,
    url: url,
    expiresAt: body.tokenExpiresAt || "",
    trialSeconds: body.trialSeconds || 0,
    renditions: body.renditions || [],
  };
}


/* Only recognize muxed layouts checked against official masters. Use the URI from this response. */
function signedLightVariant(pb) {
  var u = String(pb.url || "");
  if (!/^https:\/\/worker\.aigo\.me\/[^?#]+\/master\.m3u8$/i.test(u)) return null;
  var rs = pb.renditions;
  if (!Array.isArray(rs) || (rs.length !== 2 && rs.length !== 4)) return null;
  var four = rs.length === 4;
  var layout = four ? [
    ["media-1/stream.m3u8", 358, 640], ["media-2/stream.m3u8", 718, 1280],
    ["media-3/stream.m3u8", 1078, 1920], ["media-4/stream.m3u8", 1080, 1922]
  ] : [["v360.m3u8", 360, 640], ["v720.m3u8", 720, 1280]];
  var seen = [], low = null;
  for (var i = 0; i < rs.length; i++) {
    var r = rs[i] || {};
    if (r.audioGroup || r.audioGroupId || r.subtitleGroup || r.subtitleGroupId ||
        r.subtitlesGroup || r.subtitlesGroupId || r.videoGroup || r.videoGroupId || r.audio || r.subtitles) return null;
    var j = 0;
    for (; j < layout.length; j++) {
      var slot = layout[j];
      if (r.playlist === slot[0] && Number(r.width) === slot[1] && Number(r.height) === slot[2]) break;
    }
    if (j === layout.length || seen[j]) return null;
    seen[j] = true;
    if (j === 0) low = r;
  }
  return low ? {
    url: u.slice(0, u.lastIndexOf("/") + 1) + low.playlist,
    size: Number(low.width) + "×" + Number(low.height), keepApp: four
  } : null;
}

/* ---------------- 扩展包导出 ---------------- */

definePackage({
  id: "conflux.aigo",
  title: "爱果短剧",
  description: "爱果短剧（aigo.me）黄果短剧 / 爱果原创 / 魔改短剧：首页轮播、榜单、分类浏览、搜索、选集与即时签名取流播放",
  author: "Conflux Community",
  site: "https://aigo.me",
  icon: "https://aigo.me/icon.png",
  version: VERSION,
  engine: 1,

  permissions: {
    network: ["https://aigo.me", "https://worker.aigo.me", "https://media.aigo.me", "https://bucket.usemarkt.xyz"],
  },

  settings: [
    {
      name: "cookie",
      title: "登录 Cookie（可选）",
      type: "text",
      default: "",
      description: "选填本人的 aigo.me 登录会话；用于站方播放授权，请勿分享。",
    },
    {
      name: "preferLight",
      title: "优先极速（低码率）",
      type: "boolean",
      default: true,
      description: "开启时优先已验证的低码率画质（免主清单一跳）；关闭时优先官方自动画质。",
    },
    {
      name: "apiBase",
      title: "站点主机",
      type: "text",
      default: DEFAULT_BASE,
      description: "主站域名，域名更换时可在此修改（默认 https://aigo.me）",
    },
  ],

  extensions: [
    /* 1. 首页精选轮播 */
    {
      type: "widget",
      id: "featured",
      title: "爱果精选",
      description: "首页焦点轮播，横向大图。",
      template: "backdrop-rail",
      families: ["extraLarge"],
      header: "list",
      headerIntent: "list",
      ref: { source: "custom", id: "list:browse" },
      cache: { ttlSeconds: 900 },
      placeholderData: {
        items: [
          {
            ref: { source: "custom", id: "admin-drama-ea8a530f-24f2-47db-bb27-1d267b70bbe6", mediaType: "tv" },
            title: "琼明神女录",
            subtitle: "全 12 集 · 黄果短剧",
            rating: 8.7,
          },
          {
            ref: { source: "custom", id: "admin-drama-131e490c-2881-4397-8857-4ae20b1d96ca", mediaType: "tv" },
            title: "女友帮我操闺蜜",
            subtitle: "全 15 集 · 黄果短剧",
            rating: 5.3,
          },
          {
            ref: { source: "custom", id: "admin-drama-13f7eb8e-00d5-4387-b7c7-877a13b0d430", mediaType: "tv" },
            title: "回归-淫计通杀",
            subtitle: "黄果短剧",
          },
        ],
      },
      load: async function (ctx, input) {
        var json = await apiGet(ctx, "/api/ui/catalog/home-carousel", null, { cacheTtlSeconds: 900 });
        var data = (json && json.data) || [];
        var items = [];
        for (var i = 0; i < data.length; i++) {
          var li = toListItem(data[i]);
          if (li) items.push(li);
        }
        return { items: items };
      },
    },

    /* 2. 热门榜 */
    {
      type: "widget",
      id: "hot",
      title: "最热排行",
      description: "站内热度排行 TOP20。",
      template: "poster-ranked",
      families: ["medium", "large"],
      header: "list",
      headerIntent: "list",
      ref: { source: "custom", id: "list:hot" },
      cache: { ttlSeconds: 1800 },
      placeholderData: {
        items: [
          { ref: { source: "custom", id: "admin-drama-131e490c-2881-4397-8857-4ae20b1d96ca", mediaType: "tv" }, title: "女友帮我操闺蜜", rating: 5.3 },
          { ref: { source: "custom", id: "admin-drama-ea8a530f-24f2-47db-bb27-1d267b70bbe6", mediaType: "tv" }, title: "琼明神女录", rating: 8.7 },
        ],
      },
      load: async function (ctx, input) {
        return fetchList(ctx, { sort: "heat", pageSize: 20, cacheTtlSeconds: 1800 }, input && input.page);
      },
    },

    /* 3. 最新上架 */
    {
      type: "widget",
      id: "latest",
      title: "最新上架",
      description: "按上传时间排序，网格。",
      template: "poster-grid",
      families: ["medium", "large"],
      header: "list",
      headerIntent: "list",
      ref: { source: "custom", id: "list:latest" },
      cache: { ttlSeconds: 600 },
      placeholderData: {
        items: [
          { ref: { source: "custom", id: "admin-drama-131e490c-2881-4397-8857-4ae20b1d96ca", mediaType: "tv" }, title: "女友帮我操闺蜜" },
          { ref: { source: "custom", id: "admin-drama-13f7eb8e-00d5-4387-b7c7-877a13b0d430", mediaType: "tv" }, title: "回归-淫计通杀" },
        ],
      },
      load: async function (ctx, input) {
        return fetchList(ctx, { sort: "uploaded", pageSize: 24, cacheTtlSeconds: 600 }, input && input.page);
      },
    },

    /* 4. 分类：黄果短剧 */
    {
      type: "widget",
      id: "cat-huangguo",
      title: "黄果短剧",
      description: "站内最大分类：黄果短剧。",
      template: "poster-grid",
      families: ["medium", "large"],
      header: "list",
      headerIntent: "list",
      ref: { source: "custom", id: "list:cat:2fabdc14-040d-4521-a384-01ff6739f263" },
      cache: { ttlSeconds: 900 },
      placeholderData: {
        items: [
          { ref: { source: "custom", id: "admin-drama-131e490c-2881-4397-8857-4ae20b1d96ca", mediaType: "tv" }, title: "女友帮我操闺蜜" },
        ],
      },
      load: async function (ctx, input) {
        return fetchList(
          ctx,
          { categoryId: "2fabdc14-040d-4521-a384-01ff6739f263", sort: "updated", pageSize: 24, cacheTtlSeconds: 900 },
          input && input.page
        );
      },
    },

    /* 5. 分类：爱果原创 */
    {
      type: "widget",
      id: "cat-original",
      title: "爱果原创",
      description: "站内自制动漫/短剧。",
      template: "poster-grid",
      families: ["medium", "large"],
      header: "list",
      headerIntent: "list",
      ref: { source: "custom", id: "list:cat:550d33e8-fc22-4d3e-9548-80426fa68718" },
      cache: { ttlSeconds: 900 },
      placeholderData: {
        items: [
          { ref: { source: "custom", id: "admin-drama-ea8a530f-24f2-47db-bb27-1d267b70bbe6", mediaType: "tv" }, title: "琼明神女录" },
        ],
      },
      load: async function (ctx, input) {
        return fetchList(
          ctx,
          { categoryId: "550d33e8-fc22-4d3e-9548-80426fa68718", sort: "updated", pageSize: 24, cacheTtlSeconds: 900 },
          input && input.page
        );
      },
    },

    /* 6. 分类：魔改短剧 */
    {
      type: "widget",
      id: "cat-mogai",
      title: "魔改短剧",
      description: "AI 换脸/魔改作品。",
      template: "poster-grid",
      families: ["medium", "large"],
      header: "list",
      headerIntent: "list",
      ref: { source: "custom", id: "list:cat:6d650047-4b52-4099-8f32-3edac58526ee" },
      cache: { ttlSeconds: 900 },
      placeholderData: {
        items: [
          { ref: { source: "custom", id: "admin-drama-13f7eb8e-00d5-4387-b7c7-877a13b0d430", mediaType: "tv" }, title: "回归-淫计通杀" },
        ],
      },
      load: async function (ctx, input) {
        return fetchList(
          ctx,
          { categoryId: "6d650047-4b52-4099-8f32-3edac58526ee", sort: "updated", pageSize: 24, cacheTtlSeconds: 900 },
          input && input.page
        );
      },
    },

    /* 6b. 专题：仙侠专场（站内唯一专题，18 部） */
    {
      type: "widget",
      id: "topic-xianxia",
      title: "仙侠专场",
      description: "站内专题「仙侠专场」：仙侠/修仙主题的魔改与原创 AI 短剧。",
      template: "poster-grid",
      families: ["medium", "large"],
      header: "list",
      headerIntent: "list",
      ref: { source: "custom", id: "list:topic:xianxia" },
      cache: { ttlSeconds: 1800 },
      placeholderData: {
        items: [
          { ref: { source: "custom", id: "admin-drama-e80771d1-0192-4c69-a776-5cfedce53b2b", mediaType: "tv" }, title: "风华神女录" },
        ],
      },
      load: async function (ctx, input) {
        var json = await apiGet(ctx, "/api/ui/catalog/topics/xianxia", null, { cacheTtlSeconds: 1800 });
        var td = (json && json.data) || {};
        return mapArray(td.dramas);
      },
    },

    /* 7. 搜索 */
    {
      type: "search",
      id: "search",
      title: "爱果短剧搜索",
      search: async function (ctx, input) {
        var q = clean(input && input.query);
        if (!q) return { items: [] };
        return fetchList(ctx, { q: q }, input && input.page);
      },
    },

    /* 8. 全屏列表：全库 / 榜单 / 分类 / 标签 / 专题 */
    {
      type: "list",
      id: "list",
      title: "爱果短剧列表",
      style: "grid",
      accepts: { sources: ["custom"] },
      cache: { ttlSeconds: 600 },
      search: { id: "search" },
      tabs: async function (ctx, input) {
        var rid = String((input && input.ref && input.ref.id) || "");
        /* 只给全库入口装分段；分类/榜单专用入口保持单一语义 */
        if (rid !== "list" && rid !== "list:browse" && rid !== "list:tabs") return null;
        var out = [{ id: "browse", title: "首页推荐" }];
        try {
          var cj = await apiGet(ctx, "/api/ui/catalog/categories", null, { cacheTtlSeconds: 3600 });
          var cats = (cj && cj.data) || [];
          for (var i = 0; i < cats.length && i < 4; i++) {
            if (cats[i] && cats[i].id) out.push({ id: "cat:" + cats[i].id, title: clean(cats[i].name) || "分类" });
          }
        } catch (e) {}
        try {
          var tj = await apiGet(ctx, "/api/ui/catalog/tags", { page: 1 }, { cacheTtlSeconds: 3600 });
          var tags = (tj && tj.data) || [];
          var byName = {};
          for (var j = 0; j < tags.length; j++) {
            if (tags[j] && tags[j].name) byName[clean(tags[j].name)] = tags[j];
          }
          for (var k = 0; k < TAB_TAGS.length; k++) {
            var hit = byName[TAB_TAGS[k][0]];
            if (hit && hit.id) out.push({ id: "tag:" + hit.id, title: TAB_TAGS[k][1] });
          }
        } catch (e) {}
        if (out.length < 2) return null;
        return { tabs: out, default: "browse" };
      },
      load: async function (ctx, input) {
        var parsed = parseRefId(input && input.ref && input.ref.id);
        var page = input && input.page;
        var tab = clean(input && input.tab);
        if (tab && tab.indexOf("cat:") === 0) {
          return fetchList(ctx, { categoryId: tab.slice(4), sort: "updated", pageSize: PAGE_SIZE }, page);
        }
        if (tab && tab.indexOf("tag:") === 0) {
          return fetchList(ctx, { tagId: tab.slice(4), sort: "heat", pageSize: PAGE_SIZE }, page);
        }
        if (parsed.kind === "hot") {
          return fetchList(ctx, { sort: "heat", pageSize: PAGE_SIZE }, page);
        }
        if (parsed.kind === "latest") {
          return fetchList(ctx, { sort: "uploaded", pageSize: PAGE_SIZE, cacheTtlSeconds: 300 }, page);
        }
        if (parsed.kind === "cat") {
          return fetchList(ctx, { categoryId: parsed.value, sort: "updated", pageSize: PAGE_SIZE }, page);
        }
        if (parsed.kind === "tag") {
          return fetchList(ctx, { tagId: parsed.value, sort: "heat", pageSize: PAGE_SIZE }, page);
        }
        if (parsed.kind === "topic") {
          var tjson = await apiGet(
            ctx,
            "/api/ui/catalog/topics/" + encodeURIComponent(parsed.value),
            null,
            { cacheTtlSeconds: 600 }
          );
          var td = (tjson && tjson.data) || {};
          return mapArray(td.dramas);
        }
        return fetchList(ctx, { sort: "heat", pageSize: PAGE_SIZE }, page);
      },
    },

    /* 9. 详情 */
    {
      type: "detail",
      id: "detail",
      title: "短剧详情",
      accepts: { sources: ["custom"] },
      cache: { ttlSeconds: 300 },
      load: async function (ctx, input) {
        var ref = input && input.ref;
        if (!ref || !ref.id) return null;
        var id = String(ref.id).split("|")[0];
        if (/^(list|diag):/.test(id)) return null;

        var json = await apiGet(
          ctx,
          "/api/ui/catalog/dramas/" + encodeURIComponent(id),
          null,
          { allow404: true, cacheTtlSeconds: 300 }
        );
        if (!json) return null;
        var d = json.data || json;
        if (!d || !d.id) return null;

        var cover = coverOf(d);
        var thumb = thumbOf(d);
        var detail = {
          ref: { source: "custom", id: id, mediaType: "tv" },
          title: clean(d.title) || "爱果短剧",
        };
        if (d.description) detail.description = clean(d.description);
        if (typeof d.averageRating === "number" && d.averageRating > 0) {
          detail.rating = Math.round(d.averageRating * 10) / 10;
        }
        if (d.updatedAt) detail.releaseDate = String(d.updatedAt).slice(0, 10);
        if (cover || thumb) {
          detail.images = {
            poster: cover || thumb,
            detailPoster: cover || thumb,
            backdrop: cover || thumb,
            cover: thumb || cover,
          };
        }
        if (Array.isArray(d.tags) && d.tags.length) {
          detail.genres = d.tags.map(function (t) {
            return { id: String(t.id || t.name), title: clean(t.name) };
          });
          detail.genre = d.tags
            .slice(0, 3)
            .map(function (t) { return clean(t.name); })
            .join(" · ");
        }

        var eps = await fetchEpisodes(ctx, id, 120);
        var episodes = [];
        for (var i = 0; i < eps.length; i++) {
          var row = eps[i];
          var n = normalizeEpisode(row, i + 1);
          var ep = {
            season: 1,
            episode: n,
            title: "第 " + n + " 集",
            ref: { source: "custom", id: id + "|" + row.id + "|" + n, mediaType: "tv" },
          };
          if (row.title && clean(row.title) && clean(row.title) !== String(n)) {
            ep.title += " · " + trimText(row.title, 30);
          }
          if (cover || thumb) {
            ep.still = cover || thumb;
          }
          var badges = [];
          if (row.isVip) badges.push({ title: "VIP" });
          if (parseInt(row.unlockPoints, 10) > 0) badges.push({ title: row.unlockPoints + "点" });
          if (row.availability && row.availability !== "ready") badges.push({ title: "待发布" });
          if (badges.length) ep.badges = badges;
          episodes.push(ep);
        }
        if (episodes.length) {
          detail.episodes = episodes;
          if (cover || thumb) {
            var stills = [];
            for (var s = 0; s < Math.min(episodes.length, 60); s++) stills.push(cover || thumb);
            detail.images.stills = stills;
          }
        } else {
          detail.episodes = [
            {
              season: 1,
              episode: 1,
              title: "正片",
              ref: { source: "custom", id: id, mediaType: "tv" },
              still: cover || thumb || undefined,
            },
          ];
        }
        return detail;
      },
    },

    /* 10. 播放 */
    {
      type: "playback",
      id: "playback",
      title: "爱果短剧播放",
      accepts: { sources: ["custom"] },
      cache: { ttlSeconds: 0 },
      sources: async function (ctx, input) {
        var handlerStart = Date.now();
        var ref = input && input.ref;
        if (!ref || !ref.id) return [];
        var rawId = String(ref.id);
        if (/^(list|diag):/.test(rawId)) return [];
        var idParts = rawId.split("|");
        var id = idParts[0];
        var knownEpId = idParts[1] || "";

        /* 站点的 App 传参是准的：选了第几集就传几。只有完全没传集号时才用上次记忆兜底。
         * （黄果那种「永远传 1」的兼容不能套到这里，否则选回第 1 集会一直停在上一集。） */
        var explicit = input && typeof input.episode === "number" ? input.episode : 0;
        if (explicit > 0) {
          rememberEp(id, explicit);
        }
        var refEp = /^\d+$/.test(idParts[2] || "") ? Number(idParts[2]) : 0;
        if (explicit > 0 && refEp > 0 && refEp !== explicit) knownEpId = "";
        var epNum = explicit > 0 ? explicit : (refEp || recallEp(id) || 1);
        /* New refs carry their episode number; stale mismatched refs are resolved by number. */
        var trace = { start: handlerStart, catalogMs: 0, postMs: 0, requests: 0 };
        var pb;
        try { pb = await createPlayback(ctx, id, epNum, knownEpId, trace); }
        catch (err) { startupLog(ctx, trace, "sources_error"); throw err; }
        if (!pb) fail("unavailable", "爱果短剧没有返回第 " + epNum + " 集的播放地址", true);

        var headers = { "User-Agent": UA_IOS };
        var prefix = "aigo-" + id + "-ep" + epNum;
        var light = signedLightVariant(pb);
        var timing = "解址 " + ((Date.now() - trace.start) / 1000).toFixed(2) + " 秒 · HTTP " + trace.requests;
        function src(suffix, label, url, player) {
          return { id: prefix + suffix, name: "第 " + epNum + " 集 · " + label, url: url,
            headers: headers, player: player, skipRedirectProbe: true, description: timing + " · " + label };
        }
        /* 起播三段是串行的：主清单 → 画质子清单 → 首片，每段各等 1.5~2 秒。
         * 画质子清单的地址站方已经给了，直接交给播放器就能省掉中间一跳。 */
        var lines = [];
        var autoFirst = ctx.settings && ctx.settings.preferLight === false;
        var fast = light ? src("-light", "极速 " + light.size, light.url, "system") : null;
        var auto = src("", "官方自动", pb.url, "system");
        if (fast) {
          fast.description = timing + " · 极速 " + light.size + "（免主清单一跳）";
          auto.description = timing + " · 官方自动（可自动清晰度，多一跳）";
        }
        if (fast && !autoFirst) lines.push(fast, auto);
        else if (fast) lines.push(auto, fast);
        else lines.push(auto);
        if (!light || light.keepApp) lines.push(src("-app", "官方自动 · App 播放器", pb.url, "app"));
        startupLog(ctx, trace, "sources_ready");
        return lines;
      },
    },
  ],
});
