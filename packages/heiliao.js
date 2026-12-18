/*
 * 黑料网（heiliao.com）· Conflux 扩展包
 * 数据源：站点公开 HTML（分类页 / 详情页）与站内搜索 JSON 接口
 * 封面为 AES-128-CBC 加密的图片，需经 settings.imgProxy 指向的解密代理解出明文
 */

var VERSION = "1.1.4";
var SITE = "https://heiliao.com";
// AES-128 HLS 解密中转（Cloudflare Worker，独立部署，只代理 heiliao CDN）
var RELAY = "https://hlhls.113210833.xyz";
var UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";

// 详情页剧照/相关推荐上限，避免一次返回过多图片拖慢列表渲染
var MAX_STILLS = 12;
var MAX_RELATED = 12;

// base64url（纯 JS，避免依赖运行时可能没有的 btoa）；只用于 ASCII 的签名 URL
var B64URL_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
function b64urlEncode(str) {
  var s = String(str);
  var out = "";
  var i = 0;
  while (i < s.length) {
    var c1 = s.charCodeAt(i++) & 0xff;
    var has2 = i < s.length;
    var c2 = has2 ? s.charCodeAt(i++) & 0xff : 0;
    var has3 = i < s.length;
    var c3 = has3 ? s.charCodeAt(i++) & 0xff : 0;
    out += B64URL_CHARS.charAt(c1 >> 2);
    out += B64URL_CHARS.charAt(((c1 & 3) << 4) | (c2 >> 4));
    if (!has2) break;
    out += B64URL_CHARS.charAt(((c2 & 15) << 2) | (c3 >> 6));
    if (!has3) break;
    out += B64URL_CHARS.charAt(c3 & 63);
  }
  return out;
}
function relayPlaylistUrl(url) {
  return RELAY + "/v1/p/" + b64urlEncode(url) + ".m3u8";
}

var CATS = [
  { slug: "hlcg", title: "最新黑料" },
  { slug: "jrrs", title: "今日热瓜" },
  { slug: "jqrm", title: "热门黑料" },
  { slug: "lsdg", title: "经典黑料" },
  { slug: "xycg", title: "校园黑料" },
  { slug: "fczq", title: "反差专区" },
  { slug: "whhl", title: "网红黑料" },
  { slug: "whhj", title: "网黄合集" },
];

/* ---------------- 基础工具 ---------------- */

function fail(code, message, retryable) {
  var payload = { code: code, message: message, retryable: !!retryable };
  if (typeof ExtensionError === "function") throw new ExtensionError(payload);
  var e = new Error(message);
  e.code = code;
  e.retryable = !!retryable;
  throw e;
}

function catOf(slug) {
  for (var i = 0; i < CATS.length; i++) if (CATS[i].slug === slug) return CATS[i];
  return null;
}

function slugFromRefId(id) {
  var s = String(id || "");
  var m = s.match(/^list:cat:([a-z]+)$/);
  return m ? m[1] : null;
}

function decodeEntities(s) {
  if (!s) return "";
  return String(s)
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/&#(\d+);/g, function (m, d) {
      return String.fromCharCode(parseInt(d, 10));
    })
    .replace(/&#x([0-9a-fA-F]+);/g, function (m, h) {
      return String.fromCharCode(parseInt(h, 16));
    })
    .replace(/&amp;/g, "&");
}

function stripTags(s) {
  return decodeEntities(String(s || "").replace(/<[^>]*>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

function uniq(arr) {
  var seen = {};
  var out = [];
  for (var i = 0; i < arr.length; i++) {
    var v = arr[i];
    if (!v || seen[v]) continue;
    seen[v] = 1;
    out.push(v);
  }
  return out;
}

// widget/search 的 next 必须是 PageToken（Swift 强类型解码），list 才是任意 JSON。
// 用 list 的 {page:N} 会让整个 widget 页解码失败 → 首页 No items（pitfall #41）。
function pageToken(n) {
  return { type: "page", page: n };
}

function pageOf(page) {
  if (page && typeof page === "object") {
    var n = page.page;
    if (typeof n === "number" && n >= 1) return Math.floor(n);
  }
  if (typeof page === "number" && page >= 1) return Math.floor(page);
  return 1;
}

function settingsOf(ctx) {
  var s = (ctx && ctx.settings) || {};
  return {
    imgProxy: typeof s.imgProxy === "string" ? s.imgProxy.trim() : "",
  };
}

// 作品 id 可带分段后缀 "<articleId>:<part>"（1 起）；无后缀按第 1 段
function parseArticleId(raw) {
  var m = String(raw || "").match(/^(\d+)(?::(\d+))?$/);
  if (!m) return null;
  var part = m[2] ? parseInt(m[2], 10) : 0;
  return { id: m[1], part: part >= 1 ? part : 0 };
}

// 播放时 App 可能带 episode.ref（分集 ref）或顶层数字 episode，按 ref 后缀优先
function partOfInput(input, refPart) {
  if (refPart >= 1) return refPart;
  var ep = input && input.episode;
  if (typeof ep === "number" && ep >= 1) return Math.floor(ep);
  if (ep && typeof ep === "object") {
    if (typeof ep.episode === "number" && ep.episode >= 1) return Math.floor(ep.episode);
    var p = parseArticleId(ep.ref && ep.ref.id);
    if (p && p.part) return p.part;
  }
  return 1;
}

/* 封面：CDN 上是 AES 加密字节，App 图片管线直连只能拿到密文，
 * 必须经用户配置的解密代理；未配置时干脆不给图，避免裂图。 */
function imgOf(st, url) {
  if (!url || !st || !st.imgProxy) return undefined;
  if (st.imgProxy.indexOf("{url}") >= 0) {
    return st.imgProxy.replace("{url}", encodeURIComponent(url));
  }
  return st.imgProxy + encodeURIComponent(url);
}

// 单张图走一次 settingsOf 太浪费：循环里先算好 st 再传进来
function img(ctx, url, st) {
  return imgOf(st || settingsOf(ctx), url);
}

function webHeaders() {
  return {
    "User-Agent": UA,
    Accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "zh-CN,zh;q=0.9",
    Referer: SITE + "/",
  };
}

async function fetchHTML(ctx, path, ttl) {
  var res = await ctx.http.get(SITE + path, {
    headers: webHeaders(),
    timeoutMs: 20000,
    cacheTtlSeconds: ttl,
  });
  if (!res) fail("unavailable", "黑料网无响应", true);
  var s = res.status;
  if (s >= 200 && s < 300) {
    var d = res.data;
    if (typeof d === "string") return d;
    if (d === null || d === undefined) return "";
    return String(d);
  }
  if (s === 404) return null;
  if (s === 403) fail("unavailable", "黑料网拒绝访问（可能触发了站点风控）", false);
  if (s === 429) fail("rate_limited", "黑料网限流，稍后再试", true);
  if (s >= 500) fail("unavailable", "黑料网服务异常（HTTP " + s + "）", true);
  fail("unavailable", "黑料网请求失败（HTTP " + s + "）", false);
}

// 每个 slug 的分页正则只编译一次（loadFeed 会被反复调用）
var PAGE_RE = {};
function pageRe(slug) {
  var re = PAGE_RE[slug];
  if (!re) {
    re = PAGE_RE[slug] = new RegExp("/" + slug + "/page/(\\d+)/", "g");
  }
  re.lastIndex = 0;
  return re;
}

/* ---------------- 列表页解析 ---------------- */

function parseFeed(html, slug) {
  var text = String(html || "")
    .replace(/<template[\s\S]*?<\/template>/g, "")
    .replace(/<script[\s\S]*?<\/script>/g, "")
    .replace(/<style[\s\S]*?<\/style>/g, "");
  var chunks = text.split('<div class="video-item">');
  var items = [];
  var seen = {};
  for (var i = 1; i < chunks.length; i++) {
    var seg = chunks[i];
    var href = seg.match(/href="\/archives\/(\d+)\/"/);
    if (!href) continue;
    var id = href[1];
    if (seen[id]) continue;
    var title = seg.match(/<h3[^>]*class="[^"]*title[^"]*"[^>]*>([\s\S]*?)<\/h3>/);
    if (!title) continue;
    var t = stripTags(title[1]);
    if (!t) continue;
    seen[id] = 1;
    var thumb = seg.match(/(?:z|x)-image-loader-url="([^"]+)"/);
    var date = seg.match(/class="date-xxx">([^<]*)</);
    items.push({
      id: id,
      title: t,
      thumb: thumb ? decodeEntities(thumb[1]) : "",
      date: date ? date[1].trim() : "",
      hot: /class="ishot"/.test(seg),
    });
  }
  var lastPage = 1;
  if (slug) {
    var re = pageRe(slug);
    var m;
    while ((m = re.exec(text))) {
      var n = parseInt(m[1], 10);
      if (n > lastPage) lastPage = n;
    }
  }
  return { items: items, lastPage: lastPage };
}

function feedItemToListItem(ctx, it, st, extra) {
  st = st || settingsOf(ctx);
  var item = {
    ref: { source: "custom", id: String(it.id) },
    title: it.title,
  };
  var sub = [];
  if (it.date) sub.push(it.date);
  if (it.hot) sub.push("热");
  if (sub.length) item.subtitle = sub.join(" · ");
  var poster = imgOf(st, it.thumb);
  if (poster) item.images = { backdrop: poster, poster: poster, cover: poster };
  if (extra) for (var k in extra) if (extra[k] !== undefined) item[k] = extra[k];
  return item;
}

async function loadFeed(ctx, slug, page) {
  var cat = catOf(slug);
  if (!cat) fail("invalid_params", "未知栏目：" + slug, false);
  var path = page > 1 ? "/" + slug + "/page/" + page + "/" : "/" + slug + "/";
  var html = await fetchHTML(ctx, path, 600);
  if (html === null) return { items: [], lastPage: 1 };
  return parseFeed(html, slug);
}

// 四个 widget 的 load 完全同构，抽工厂避免复制粘贴漂移
function makeFeedLoader(slug) {
  return async function (ctx, input) {
    var page = pageOf(input && input.page);
    var res = await loadFeed(ctx, slug, page);
    var st = settingsOf(ctx);
    var out = {
      items: res.items.map(function (it) {
        return feedItemToListItem(ctx, it, st);
      }),
    };
    if (page < res.lastPage) out.next = pageToken(page + 1);
    return out;
  };
}

/* ---------------- 搜索 ---------------- */

async function searchJSON(ctx, word, page) {
  var body = "word=" + encodeURIComponent(word) + "&page=" + page;
  var res = await ctx.http.post(SITE + "/index/search_article", body, {
    headers: {
      "User-Agent": UA,
      "X-Requested-With": "XMLHttpRequest",
      "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
      Accept: "application/json, text/plain, */*",
      Referer: SITE + "/index/search",
    },
    timeoutMs: 20000,
  });
  if (!res) fail("unavailable", "黑料网无响应", true);
  if (res.status === 429) fail("rate_limited", "黑料网限流，稍后再试", true);
  if (res.status < 200 || res.status >= 300) {
    fail("unavailable", "黑料网搜索失败（HTTP " + res.status + "）", res.status >= 500);
  }
  var data = res.data;
  if (typeof data === "string") {
    try {
      data = JSON.parse(data);
    } catch (e) {
      fail("unavailable", "黑料网搜索返回了无法解析的数据", true);
    }
  }
  if (!data || typeof data !== "object") fail("unavailable", "黑料网搜索返回为空", true);
  if (data.code === -9999) fail("invalid_params", "搜索关键词无效", false);
  if (data.code !== 0) fail("unavailable", "黑料网搜索出错：" + (data.msg || data.code), true);
  return data.data || {};
}

/* ---------------- 详情页解析 ---------------- */

function playerMeta(html, pos) {
  var start = html.lastIndexOf('<div class="dplayer"', pos);
  var seg = start >= 0 ? html.slice(start, pos) : html.slice(Math.max(0, pos - 1500), pos);
  var vid = (seg.match(/data-video_id="([^"]*)"/) || [])[1] || "";
  var vtitle = (seg.match(/data-video_title="([^"]*)"/) || [])[1] || "";
  var dtitle = (seg.match(/data-display_title="([^"]*)"/) || [])[1] || "";
  return { videoId: decodeEntities(vid), title: decodeEntities(vtitle || dtitle) };
}

function parsePlayers(html) {
  var players = [];
  // 站方每个 .dplayer 是一个独立视频分段（一帖多段），data-hevc_player_index 只是分段序号+HEVC 协商索引
  var re = /data-hevc_player_index="(\d+)"[^>]*?config='([\s\S]*?)'/g;
  var m;
  while ((m = re.exec(html))) {
    var json;
    try {
      json = JSON.parse(m[2]);
    } catch (e) {
      continue;
    }
    var v = (json && json.video) || {};
    var lines = [];
    if (Array.isArray(v.urls)) {
      for (var i = 0; i < v.urls.length; i++) {
        var u = v.urls[i];
        if (u && u.url) lines.push({ name: u.name || "线路" + (i + 1), url: u.url });
      }
    }
    if (v.url && !lines.length) lines.push({ name: "线路1", url: v.url });
    var meta = playerMeta(html, m.index);
    players.push({
      videoId: meta.videoId,
      title: meta.title,
      url: v.url || (lines[0] && lines[0].url) || "",
      pic: v.pic || "",
      type: v.type || "",
      lines: lines,
    });
  }
  if (!players.length) {
    // 双引号属性写法兜底（内层引号被转义成 &quot;）
    var re2 = /config="([\s\S]*?)"/g;
    var m2;
    while ((m2 = re2.exec(html))) {
      var raw = decodeEntities(m2[1]);
      var json2;
      try {
        json2 = JSON.parse(raw);
      } catch (e) {
        continue;
      }
      var v2 = (json2 && json2.video) || {};
      var lines2 = [];
      if (Array.isArray(v2.urls)) {
        for (var j = 0; j < v2.urls.length; j++) {
          if (v2.urls[j] && v2.urls[j].url) lines2.push({ name: v2.urls[j].name || "线路" + (j + 1), url: v2.urls[j].url });
        }
      }
      if (v2.url && !lines2.length) lines2.push({ name: "线路1", url: v2.url });
      var meta2 = playerMeta(html, m2.index);
      players.push({
        videoId: meta2.videoId,
        title: meta2.title,
        url: v2.url || (lines2[0] && lines2[0].url) || "",
        pic: v2.pic || "",
        type: v2.type || "",
        lines: lines2,
      });
    }
  }
  return players;
}

function parseDetail(html, id) {
  var h1 = html.match(/<h1[^>]*class="[^"]*detail-title[^"]*"[^>]*>([\s\S]*?)<\/h1>/);
  var title = h1 ? stripTags(h1[1]) : "";
  if (!title) {
    var any = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/);
    title = any ? stripTags(any[1]) : "";
  }

  var time = html.match(/<time[^>]*datetime="([^"]+)"/);
  var date = time ? time[1] : (html.match(/(202\d-\d{2}-\d{2})/) || [])[1] || "";

  var plates = [];
  var plateBlock = html.match(/<div class="plates">([\s\S]*?)<\/div>/);
  if (plateBlock) {
    var pa = plateBlock[1].match(/<a[^>]*href="\/([a-z]+)\/"[^>]*>([\s\S]*?)<\/a>/g) || [];
    for (var i = 0; i < pa.length; i++) {
      var href = pa[i].match(/href="\/([a-z]+)\//);
      var label = stripTags(pa[i]);
      if (href && label) plates.push({ slug: href[1], title: label });
    }
  }

  var typeNames = (html.match(/data-video_type_name="([^"]*)"/) || [])[1] || "";
  var tagNames = (html.match(/data-video_tag_name="([^"]*)"/) || [])[1] || "";

  var desc = (html.match(/<meta[^>]*property="og:description"[^>]*content="([^"]*)"/) || [])[1];
  if (!desc) {
    var m = html.match(/<div class="editormd-preview">([\s\S]*?)<\/div>/);
    if (m) desc = stripTags(m[1]).slice(0, 160);
  }

  var stills = [];
  var zoom = html.match(/data-image-zoom="([^"]+)"/g) || [];
  for (var z = 0; z < zoom.length; z++) {
    var u = zoom[z].match(/data-image-zoom="([^"]+)"/);
    if (u) stills.push(decodeEntities(u[1]));
  }

  var related = [];
  var rc = html.match(/<a[^>]*class="relation-card"[^>]*href="\/archives\/(\d+)\/"[^>]*>([\s\S]*?)<\/a>/g) || [];
  var seen = {};
  for (var r = 0; r < rc.length; r++) {
    var rid = (rc[r].match(/\/archives\/(\d+)\//) || [])[1];
    if (!rid || seen[rid]) continue;
    var rImg = rc[r].match(/(?:z|x)-image-loader-url="([^"]+)"/);
    var rAlt = rc[r].match(/alt="([^"]*)"/);
    var rTitle = rAlt ? decodeEntities(rAlt[1]) : "";
    if (!rTitle) continue;
    seen[rid] = 1;
    related.push({ id: rid, title: rTitle, thumb: rImg ? decodeEntities(rImg[1]) : "" });
  }

  var players = parsePlayers(html);

  return {
    id: String(id),
    title: title,
    date: date,
    plates: plates,
    typeNames: typeNames ? typeNames.split(",").filter(Boolean) : [],
    tagNames: tagNames ? tagNames.split(",").filter(Boolean) : [],
    description: desc ? decodeEntities(desc) : "",
    stills: uniq(stills),
    related: related,
    players: players,
  };
}

/* ---------------- 数据映射 ---------------- */

function detailToItem(ctx, d) {
  var st = settingsOf(ctx);
  var primary = d.players.length ? d.players[0] : null;
  var cover = primary && primary.pic ? primary.pic : d.stills[0] || "";

  var detail = {
    ref: { source: "custom", id: d.id },
    title: d.title || "黑料网 #" + d.id,
  };

  var sub = [];
  if (d.date) sub.push(d.date);
  if (d.plates.length) sub.push(d.plates[0].title);
  if (sub.length) detail.subtitle = sub.join(" · ");

  if (d.description) detail.description = d.description.slice(0, 400);

  var genres = [];
  for (var g = 0; g < d.typeNames.length && genres.length < 3; g++) genres.push(d.typeNames[g]);
  for (var t = 0; t < d.tagNames.length && genres.length < 3; t++) {
    if (genres.indexOf(d.tagNames[t]) < 0) genres.push(d.tagNames[t]);
  }
  if (genres.length) detail.genre = genres.join(" / ");

  if (d.date) detail.releaseDate = d.date;

  var images = {};
  var poster = imgOf(st, cover);
  if (poster) {
    images.poster = poster;
    images.detailPoster = poster;
    images.backdrop = poster;
    images.cover = poster;
  }
  var stills = [];
  for (var s = 0; s < d.stills.length && stills.length < MAX_STILLS; s++) {
    var su = imgOf(st, d.stills[s]);
    if (su) stills.push(su);
  }
  if (stills.length) images.stills = stills;
  if (Object.keys(images).length) detail.images = images;

  // 图文文章没有播放器：不给 episodes，免得出现点了必然报错的「图文」选集
  // 一帖多段视频：每段一个 episode，ref 带 ":<段号>" 让播放页能定位到具体那段
  if (d.players.length) {
    var episodes = [];
    var multi = d.players.length > 1;
    for (var e = 0; e < d.players.length; e++) {
      var pl = d.players[e];
      var part = e + 1;
      var ep = {
        season: 1,
        episode: part,
        title: multi ? "第" + part + "段" : "正片",
      };
      var epStill = imgOf(st, pl.pic || cover);
      if (epStill) ep.still = epStill;
      else if (poster) ep.still = poster;
      else if (stills.length) ep.still = stills[0];
      if (multi) ep.ref = { source: "custom", id: d.id + ":" + part };
      episodes.push(ep);
    }
    detail.episodes = episodes;
  }

  var rel = [];
  for (var k = 0; k < d.related.length && rel.length < MAX_RELATED; k++) {
    var it = d.related[k];
    var relItem = { ref: { source: "custom", id: it.id }, title: it.title };
    var rp = imgOf(st, it.thumb);
    if (rp) relItem.images = { backdrop: rp, poster: rp, cover: rp };
    rel.push(relItem);
  }
  if (rel.length) detail.related = rel;

  return detail;
}

/* ---------------- 包定义 ---------------- */

definePackage({
  id: "conflux.heiliao",
  title: "黑料网",
  description: "黑料网（heiliao.com）吃瓜视频：最新黑料、今日热瓜、热门榜、分类浏览、搜索、详情与多线路播放",
  author: "Minis",
  site: "https://heiliao.com",
  icon: "https://heiliao.com/static/v4/__base/images/common/logo-nav.png",
  version: VERSION,
  engine: 1,
  permissions: {
    // 站点本体 + 图床（站点会轮换图床域）+ 默认解密代理（imgProxy 改到别的域需自行同步这里）
    // 播放 CDN / 密钥 / 分片域名每次下发都会变（op.* / as.* / qw.* 等），旧版 App 会用
    // permissions.network 校验播放器请求，漏写会「解析媒体…」一直转圈（官方 ddys 同样列全 CDN）
    network: [
      SITE,
      "https://pic.biacea.cn",
      "https://new.biacea.cn",
      "https://pic.vojggi.cn",
      "https://new.vojggi.cn",
      "https://hl.113210833.xyz",
      RELAY,
      // 常规播放 CDN 与密钥/分片 CDN（站点会轮换子域，显式列出以兼容按 host 校验的 App 版本）
      "https://op.orwebn.cn",
      "https://op.micgqv.cn",
      "https://op.mlqqin.cn",
      "https://op.rfcbyf.cn",
      "https://qw.oolrvd.cn",
      "https://as.oolrvd.cn",
      "https://qw.mkimfs.cn",
      "https://as.mkimfs.cn",
      "https://qw.mlqqin.cn",
      "https://as.mlqqin.cn",
      "https://qw.xqysih.cn",
      "https://as.xqysih.cn",
      "https://",
    ],
  },
  settings: [
    {
      name: "imgProxy",
      title: "封面解密代理",
      type: "text",
      default: "https://hl.113210833.xyz/i?u=",
      description:
        "站点封面是 AES-128-CBC 密文，必须经解密代理转明文。默认走自定义域（workers.dev 在国内被 DNS 污染）；填 {url} 可自定义拼接位置，留空则不显示封面。",
    },
  ],
  extensions: [
    {
      type: "widget",
      id: "newest",
      title: "最新黑料",
      description: "每日最新吃瓜爆料",
      template: "backdrop-rail",
      headerIntent: "list",
      ref: { source: "custom", id: "list:cat:hlcg" },
      cache: { ttlSeconds: 900 },
      placeholderData: {
        items: [
          { ref: { source: "custom", id: "0" }, title: "最新黑料" },
          { ref: { source: "custom", id: "1" }, title: "今日新瓜" },
          { ref: { source: "custom", id: "2" }, title: "吃瓜爆料" },
        ],
      },
      load: makeFeedLoader("hlcg"),
    },
    {
      type: "widget",
      id: "today",
      title: "今日热瓜",
      description: "当天热点爆料",
      template: "backdrop-rail",
      headerIntent: "list",
      ref: { source: "custom", id: "list:cat:jrrs" },
      cache: { ttlSeconds: 900 },
      placeholderData: {
        items: [
          { ref: { source: "custom", id: "0" }, title: "今日热瓜" },
          { ref: { source: "custom", id: "1" }, title: "热点爆料" },
        ],
      },
      load: makeFeedLoader("jrrs"),
    },
    {
      type: "widget",
      id: "hot",
      title: "热门黑料",
      description: "站内热门爆料",
      template: "ranked-list",
      headerIntent: "list",
      ref: { source: "custom", id: "list:cat:jqrm" },
      cache: { ttlSeconds: 1800 },
      placeholderData: {
        items: [
          { ref: { source: "custom", id: "0" }, title: "热门黑料" },
          { ref: { source: "custom", id: "1" }, title: "高热度爆料" },
        ],
      },
      load: makeFeedLoader("jqrm"),
    },
    {
      type: "widget",
      id: "wanghuang",
      title: "网黄合集",
      description: "网黄分类合集",
      template: "backdrop-rail",
      headerIntent: "list",
      ref: { source: "custom", id: "list:cat:whhj" },
      cache: { ttlSeconds: 1800 },
      placeholderData: {
        items: [
          { ref: { source: "custom", id: "0" }, title: "网黄合集" },
          { ref: { source: "custom", id: "1" }, title: "合集内容" },
        ],
      },
      load: makeFeedLoader("whhj"),
    },

    {
      type: "search",
      id: "main",
      title: "黑料搜索",
      cache: { ttlSeconds: 600 },
      search: async function (ctx, input) {
        var q = String((input && input.query) || "").trim();
        if (!q) return { items: [] };
        var page = pageOf(input && input.page);
        var data = await searchJSON(ctx, q, page);
        var st = settingsOf(ctx);
        var rows = Array.isArray(data.list) ? data.list : [];
        var items = [];
        for (var i = 0; i < rows.length; i++) {
          var r = rows[i];
          if (!r || !r.id || r.is_ad) continue;
          var item = {
            ref: { source: "custom", id: String(r.id) },
            title: decodeEntities(r.title || ""),
          };
          var plate = "";
          if (Array.isArray(r.plates) && r.plates.length) plate = r.plates[0].name || "";
          var sub = [];
          if (plate) sub.push(plate);
          if (r.created_date) sub.push(r.created_date);
          if (sub.length) item.subtitle = sub.join(" · ");
          if (r.seo_description) item.description = decodeEntities(String(r.seo_description)).slice(0, 120);
          if (r.seo_keywords) {
            var kw = String(r.seo_keywords).split(",").filter(Boolean).slice(0, 3);
            if (kw.length) item.genre = kw.join(" / ");
          }
          if (r.created_date) item.releaseDate = r.created_date;
          var p = imgOf(st, r.thumb);
          if (p) item.images = { backdrop: p, poster: p, cover: p };
          items.push(item);
        }
        var out = { items: items };
        var total = parseInt(data.total_page, 10) || 1;
        if (page < total && rows.length > 0) out.next = pageToken(page + 1);
        return out;
      },
    },

    {
      type: "list",
      id: "browse",
      title: "分类浏览",
      style: "backdrop-grid",
      accepts: { sources: ["custom"] },
      search: { id: "main" },
      cache: { ttlSeconds: 600 },
      tabs: async function (ctx, input) {
        var def = slugFromRefId(input && input.ref && input.ref.id) || "hlcg";
        return {
          tabs: CATS.map(function (c) {
            return { id: c.slug, title: c.title };
          }),
          default: def,
        };
      },
      load: async function (ctx, input) {
        var slug = (input && input.tab) || slugFromRefId(input && input.ref && input.ref.id) || "hlcg";
        if (!catOf(slug)) slug = "hlcg";
        var page = pageOf(input && input.page);
        var res = await loadFeed(ctx, slug, page);
        var st = settingsOf(ctx);
        var out = {
          items: res.items.map(function (it) {
            return feedItemToListItem(ctx, it, st);
          }),
        };
        if (page < res.lastPage) out.next = pageToken(page + 1);
        return out;
      },
    },

    {
      type: "detail",
      id: "main",
      title: "黑料详情",
      accepts: { sources: ["custom"] },
      cache: { ttlSeconds: 180 },
      load: async function (ctx, input) {
        var ref = input && input.ref;
        var parsed = parseArticleId(ref && ref.id);
        if (!parsed) return null;
        var html = await fetchHTML(ctx, "/archives/" + parsed.id + "/", 180);
        if (html === null) return null;
        var d = parseDetail(html, parsed.id);
        if (!d.title) return null;
        return detailToItem(ctx, d);
      },
    },

    {
      type: "playback",
      id: "main",
      title: "黑料播放",
      accepts: { sources: ["custom"] },
      cache: { ttlSeconds: 0 },
      sources: async function (ctx, input) {
        var ref = input && input.ref;
        var parsed = parseArticleId(ref && ref.id);
        if (!parsed) {
          fail("invalid_params", "缺少作品 id", false);
        }
        var id = parsed.id;
        var html = await fetchHTML(ctx, "/archives/" + id + "/", 0);
        if (html === null) fail("not_found", "作品不存在或已下架", false);
        var d = parseDetail(html, id);
        if (!d.players.length) fail("not_found", "该内容没有可播放的视频", false);

        var part = partOfInput(input, parsed.part);
        var p = d.players[part - 1];
        if (!p) fail("not_found", "视频分段不存在（共 " + d.players.length + " 段）", false);

        var out = [];
        var seen = {};
        for (var l = 0; l < p.lines.length; l++) {
          var line = p.lines[l];
          if (!line.url || seen[line.url]) continue;
          seen[line.url] = 1;
          out.push({
            id: "line-" + out.length,
            name: line.name || "线路" + (l + 1),
            // Conflux 3.0 播放器缺 AES-128 HLS 的 crypto 支持：经自己的 Worker 解开分片后再交给播放器
            url: relayPlaylistUrl(line.url),
            description: p.type === "hls" ? "HLS" : "",
            headers: {
              "User-Agent": UA,
              Referer: SITE + "/",
              "Accept-Encoding": "identity",
            },
            // 直链无重定向；腾讯 CDN 对 HEAD 返回 405，跳过 App 的预探测避免卡在探测/解析阶段
            skipRedirectProbe: true,
            // 固定系统播放器（AVPlayer）：内置 app 播放器在此源上卡「解析媒体...」
            player: "system",
          });
        }
        if (!out.length) fail("unavailable", "没有取到可用的播放地址", true);
        return out;
      },
    },
  ],
});
