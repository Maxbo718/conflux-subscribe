/*
 * 每日大赛（mrds66.com / 镜像 mrds.com）· Conflux 扩展包
 * 数据源：站点公开 HTML（分类页 / 搜索页 / 详情页）
 * 封面为 AES-128-CBC 加密图片，必须经 settings.imgProxy 指向的解密代理解出明文
 * 视频为直连 HLS（AES-128），仅 playback 返回，不进列表/详情
 *
 * v1.0.2：多线路。主域 mrds66.com 在部分地区被 UDP53 投毒（连接即拒/TLS 失败），
 * 真 IP 上又有 CloudFront PoW 挑战页（403 Loading）；镜像 www.mrds.com 匿名可取。
 * HOSTS 顺序尝试，记住首个返回真实页面的线路；封面同时兼容镜像的 z-bg-loader-url。
 */

var VERSION = "1.0.2";
// 展示用主域（site/icon/文档）；实际抓取走 HOSTS
var SITE = "https://www.mrds66.com";
// 抓取线路：镜像在前（2026-12-25 实测匿名 200），主域在后兜底
var HOSTS = ["https://www.mrds.com", SITE];
// 进程内记住首个可用线路；失败时重置后按顺序重试
var liveHost = null;
var UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";

// 详情页剧照上限，避免一次返回过多图片拖慢渲染
var MAX_STILLS = 12;

// 默认解密代理（v1.0.1）：站点封面是 AES-128-CBC 密文，不配代理就一张图都没有。
// 这个 Worker 已部署并实测出图；用户填了别的代理则优先用用户的。
var DEFAULT_PROXY = "https://mrdsimg.113210833.xyz/i?u=";

var CATS = [
  { slug: "mrds", title: "每日大赛" },
  { slug: "ztds", title: "主题大赛" },
  { slug: "rstt", title: "热搜吃瓜" },
  { slug: "xazd", title: "校园学生" },
  { slug: "blyp", title: "必撸大赛" },
  { slug: "fctg", title: "反差泄密" },
  { slug: "mhds", title: "网红黑料" },
  { slug: "lqdp", title: "猎奇重口" },
  { slug: "jdsj", title: "AV看片" },
  { slug: "mxwh", title: "明星大赛" },
  { slug: "smdh", title: "动漫之家" },
  { slug: "dypd", title: "影视国漫" },
  { slug: "mtds", title: "cos写真" },
  { slug: "ysds", title: "声控ASMR" },
  { slug: "czds", title: "寸止挑战" },
  { slug: "hjds", title: "混剪PMV" },
  { slug: "tgds", title: "原创投稿" },
  { slug: "omjp", title: "欧美精品" },
  { slug: "qwcs", title: "全网参赛" },
  { slug: "aijc", title: "AI剧场" },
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
  var m = String(id || "").match(/^list:cat:([a-z]+)$/);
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

// widget/search 的 next 必须是强类型 PageToken，list 才是任意 JSON。
// 用 {page:N} 会让 widget 整页解码失败 → 首页 No items（pitfall #41）。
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
    // 空字符串也兜底到默认代理：老用户存过空值不能永远不出图
    imgProxy: (typeof s.imgProxy === "string" && s.imgProxy.trim()) || DEFAULT_PROXY,
    // 默认 true：与 settings 的 default 一致，ctx.settings 缺该键时不能当作关闭
    allEpisodes: s.allEpisodes !== false,
  };
}

/* 封面：图床返回 AES 密文字节，App 图片管线直连只能拿到密文，
 * 必须经解密代理；未配置时不给图，避免裂图。 */
function imgOf(st, url) {
  if (!url || !st || !st.imgProxy) return undefined;
  var u = String(url);
  if (u.indexOf("http://") === 0) u = "https://" + u.slice(7);
  if (st.imgProxy.indexOf("{url}") >= 0) {
    return st.imgProxy.replace("{url}", encodeURIComponent(u));
  }
  return st.imgProxy + encodeURIComponent(u);
}

function webHeaders(host, refPath) {
  return {
    "User-Agent": UA,
    Accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "zh-CN,zh;q=0.9",
    Referer: host + (refPath || "/"),
  };
}

// 响应头里的 location（运行时键名大小写不保证）
function locationOf(headers) {
  if (!headers) return "";
  for (var k in headers) {
    if (k.toLowerCase() === "location") return String(headers[k]);
  }
  return "";
}

// CloudFront PoW 挑战页：<title>Loading</title> + document.cookie="mdv=...
function isChallengePage(html) {
  return /<title>Loading<\/title>/.test(html) || /document\.cookie\s*=\s*"mdv=/.test(html);
}

// 按线路取页面；返回 HTML 字符串，404 返回 null；全部线路失败才 fail
async function fetchHTML(ctx, path, ttl) {
  var order = liveHost ? [liveHost].concat(HOSTS.filter(function (h) { return h !== liveHost; })) : HOSTS.slice();
  var lastErr = null;
  var lastCode = "unavailable";
  var lastRetry = true;
  // 记录本线路失败原因；403/4xx 不可重试，429/5xx/网络错误可重试
  function note(host, msg, code, retry) {
    lastErr = msg;
    lastCode = code;
    lastRetry = retry;
    if (liveHost === host) liveHost = null;
  }
  for (var i = 0; i < order.length; i++) {
    var host = order[i];
    var res;
    try {
      res = await ctx.http.get(host + path, {
        headers: webHeaders(host),
        timeoutMs: 20000,
        cacheTtlSeconds: ttl,
      });
    } catch (e) {
      // TLS/连接失败：典型的 DNS 投毒表现，换下一线路
      note(host, "连接失败：" + (e && e.message ? e.message : "网络异常"), "unavailable", true);
      continue;
    }
    if (!res) {
      note(host, "无响应", "unavailable", true);
      continue;
    }
    var s = res.status;
    var d = res.data;
    if (typeof d !== "string") d = d === null || d === undefined ? "" : String(d);
    // 镜像对无结果搜索 302 到 /search-empty/，按空列表处理（不跟跳转时也正确）
    if (s >= 300 && s < 400) {
      var loc = locationOf(res.headers);
      if (/\/search-empty\//.test(loc) || /\/search-empty\//.test(path)) {
        liveHost = host;
        return "";
      }
      note(host, "跳转（HTTP " + s + "）", "unavailable", false);
      continue;
    }
    if (s === 404) {
      liveHost = host;
      return null;
    }
    if (s >= 200 && s < 300) {
      if (isChallengePage(d)) {
        note(host, "拒绝访问（站点风控挑战页）", "unavailable", false);
        continue;
      }
      liveHost = host;
      return d;
    }
    if (s === 403) {
      note(host, "拒绝访问（可能触发了站点风控）", "unavailable", false);
      continue;
    }
    if (s === 429) {
      note(host, "限流，稍后再试", "rate_limited", true);
      continue;
    }
    if (s >= 500) {
      note(host, "服务异常（HTTP " + s + "）", "unavailable", true);
      continue;
    }
    note(host, "请求失败（HTTP " + s + "）", "unavailable", false);
  }
  fail(lastCode, "每日大赛" + (lastErr || "连接失败"), lastRetry);
}

/* ---------------- 列表页解析 ---------------- */

// 站方分页形如 /category/rstt/2/、/search/{kw}/2/、/page/2/
// 页码上限优先取跳页框 data-num，其次取 page-navigator 里最大页码
function lastPageOf(text) {
  var m = text.match(/data-num="(\d+)"/);
  if (m) {
    var n = parseInt(m[1], 10);
    if (n >= 1) return n;
  }
  var re = /(?:category\/[a-z]+\/|search\/[^"']*\/|)page\/(\d+)\//g;
  var best = 1;
  var mm;
  while ((mm = re.exec(text))) {
    var v = parseInt(mm[1], 10);
    if (v > best) best = v;
  }
  return best;
}

function parseFeed(html) {
  // 注意：不能先剥 <script>——封面 URL 就在 loadBannerDirect('...') 里
  var text = String(html || "").replace(/<style[\s\S]*?<\/style>/g, "");
  var blocks = text.match(/<article\b[\s\S]*?<\/article>/g) || [];
  var items = [];
  var seen = {};
  for (var i = 0; i < blocks.length; i++) {
    var seg = blocks[i];
    // 广告位：class="ad-item"，无 /archives/ 链接
    if (/class="[^"]*ad-item[^"]*"/.test(seg.slice(0, 120))) continue;
    var href = seg.match(/href="\/archives\/(\d+)\/"/) || seg.match(/\/archives\/(\d+)\//);
    if (!href) continue;
    var id = href[1];
    if (seen[id]) continue;
    var tm =
      seg.match(/class="post-card-title"[^>]*>([\s\S]*?)<\/h2>/) ||
      seg.match(/<h2[^>]*>([\s\S]*?)<\/h2>/);
    var title = tm ? stripTags(tm[1]) : "";
    if (!title) continue;
    seen[id] = 1;
    var img =
      seg.match(/loadBannerDirect\(\s*'([^']+)'/) ||
      seg.match(/loadBannerDirect\(\s*"([^"]+)"/) ||
      seg.match(/loadBackgroundImage\(\s*'([^']+)'/) ||
      // 镜像 mrds.com（2026-12-25 实测）：封面在 z-bg-loader-url / itemprop=image
      seg.match(/z-bg-loader-url="([^"]+)"/) ||
      seg.match(/itemprop="image"[^>]*content="([^"]+)"/) ||
      seg.match(/data-src="([^"]+)"/);
    var dm = seg.match(/itemprop="datePublished"[^>]*content="([^"]+)"/);
    var tagsM = seg.match(/<span>([^<]*,[^<]*)<\/span>/);
    items.push({
      id: id,
      title: title,
      thumb: img ? decodeEntities(img[1]) : "",
      date: dm ? dm[1].slice(0, 10) : "",
      tags: tagsM ? stripTags(tagsM[1]).split(",").filter(Boolean) : [],
    });
  }
  return { items: items, lastPage: lastPageOf(text) };
}

function feedItemToListItem(it, st) {
  var item = {
    ref: { source: "custom", id: String(it.id) },
    title: it.title,
  };
  var sub = [];
  if (it.date) sub.push(it.date);
  if (it.tags && it.tags.length) sub.push(it.tags[it.tags.length - 1]);
  if (sub.length) item.subtitle = sub.join(" · ");
  if (it.tags && it.tags.length) item.genre = it.tags.slice(0, 2).join(" / ");
  if (it.date) item.releaseDate = it.date;
  var poster = imgOf(st, it.thumb);
  if (poster) item.images = { backdrop: poster, poster: poster, cover: poster };
  return item;
}

function feedPath(slug, page) {
  return page > 1 ? "/category/" + slug + "/" + page + "/" : "/category/" + slug + "/";
}

async function loadFeed(ctx, slug, page) {
  var cat = catOf(slug);
  if (!cat) fail("invalid_params", "未知栏目：" + slug, false);
  var html = await fetchHTML(ctx, feedPath(slug, page), 600);
  if (html === null) return { items: [], lastPage: 1 };
  return parseFeed(html);
}

// 多个 widget 的 load 完全同构，抽工厂避免复制粘贴漂移
function makeFeedLoader(slug) {
  return async function (ctx, input) {
    var page = pageOf(input && input.page);
    var res = await loadFeed(ctx, slug, page);
    var st = settingsOf(ctx);
    var out = {
      items: res.items.map(function (it) {
        return feedItemToListItem(it, st);
      }),
    };
    if (page < res.lastPage && out.items.length) out.next = pageToken(page + 1);
    return out;
  };
}

/* ---------------- 搜索 ---------------- */

function searchPath(word, page) {
  var base = "/search/" + encodeURIComponent(word) + "/";
  return page > 1 ? base + page + "/" : base;
}

async function searchHTML(ctx, word, page) {
  var html = await fetchHTML(ctx, searchPath(word, page), 300);
  if (html === null) return { items: [], lastPage: 1 };
  return parseFeed(html);
}

/* ---------------- 详情页解析 ---------------- */

// data-config='{...}' 用括号配对扫描，避免 JSON 内含单引号时被正则截断
function extractConfigs(html) {
  var out = [];
  var key = "data-config=";
  var from = 0;
  while (true) {
    var at = html.indexOf(key, from);
    if (at < 0) break;
    var i = at + key.length;
    var quote = html.charAt(i);
    if (quote !== "'" && quote !== '"') {
      from = i;
      continue;
    }
    i++;
    var start = i;
    var depth = 0;
    var inStr = false;
    var esc = false;
    for (; i < html.length; i++) {
      var c = html.charAt(i);
      if (inStr) {
        if (esc) esc = false;
        else if (c === "\\") esc = true;
        else if (c === '"') inStr = false;
        continue;
      }
      if (c === '"') {
        inStr = true;
        continue;
      }
      if (c === "{") depth++;
      else if (c === "}") {
        depth--;
        if (depth === 0) {
          i++;
          break;
        }
      } else if (c === quote) {
        break;
      }
    }
    var raw = html.slice(start, i).trim();
    if (raw) out.push(raw);
    from = i;
  }
  return out;
}

function parsePlayers(html) {
  var configs = extractConfigs(html);
  var players = [];
  for (var i = 0; i < configs.length; i++) {
    var json;
    try {
      json = JSON.parse(configs[i]);
    } catch (e) {
      continue;
    }
    var v = (json && json.video) || {};
    var lines = [];
    if (Array.isArray(v.urls)) {
      for (var k = 0; k < v.urls.length; k++) {
        var u = v.urls[k];
        if (u && u.url) lines.push({ name: u.name || "线路" + (k + 1), url: u.url });
      }
    }
    var main = v.url || "";
    if (main && !lines.length) lines.push({ name: "线路1", url: main });
    if (!main && lines.length) main = lines[0].url;
    if (!main) continue;
    players.push({
      url: main,
      pic: v.pic || "",
      type: v.type || "",
      lines: lines,
    });
  }
  return players;
}

function parseDetail(html, id) {
  var h1 =
    html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/) ||
    html.match(/class="post-title"[^>]*>([\s\S]*?)<\//);
  var title = h1 ? stripTags(h1[1]) : "";

  var dm = html.match(/itemprop="datePublished"[^>]*content="([^"]+)"/);
  var date = dm ? dm[1].slice(0, 10) : "";

  var typeNames = (html.match(/data-video_type_name="([^"]*)"/) || [])[1] || "";
  var tagNames = (html.match(/data-video_tag_name="([^"]*)"/) || [])[1] || "";

  var desc = (html.match(/property="og:description"[^>]*content="([^"]*)"/) || [])[1];
  if (!desc) {
    var md = html.match(/class="post-content"[^>]*>([\s\S]{0,4000}?)<\/div>/);
    if (md) desc = stripTags(md[1]).slice(0, 160);
  }

  var stills = [];
  var zoom = html.match(/data-xkrkllgl="([^"]+)"/g) || [];
  for (var z = 0; z < zoom.length; z++) {
    var u = zoom[z].match(/data-xkrkllgl="([^"]+)"/);
    if (u) stills.push(decodeEntities(u[1]));
  }

  var players = parsePlayers(html);

  // 封面兜底（镜像 mrds.com 无 data-xkrkllgl 剧照、dplayer 无 pic）：取 itemprop=image，
  // 但排除主题目录里的通用 social 图
  var cover = "";
  var coverRe = /itemprop="image"[^>]*content="([^"]+)"/g;
  var cm;
  while ((cm = coverRe.exec(html))) {
    var cu = decodeEntities(cm[1]);
    if (/\/usr\/themes\//.test(cu)) continue;
    cover = cu;
    break;
  }

  return {
    id: String(id),
    title: title,
    date: date,
    typeNames: typeNames ? typeNames.split(",").filter(Boolean) : [],
    tagNames: tagNames ? tagNames.split(",").filter(Boolean) : [],
    description: desc ? decodeEntities(desc) : "",
    stills: uniq(stills),
    cover: cover,
    players: players,
  };
}

/* ---------------- 数据映射 ---------------- */

function detailToItem(ctx, d) {
  var st = settingsOf(ctx);
  var cover = (d.players[0] && d.players[0].pic) || d.stills[0] || d.cover || "";

  var detail = {
    ref: { source: "custom", id: d.id },
    title: d.title || "每日大赛 #" + d.id,
  };

  var sub = [];
  if (d.date) sub.push(d.date);
  if (d.typeNames.length) sub.push(d.typeNames[0]);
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

  // 一帖多个 dplayer 是真实分段视频（data-video_id 尾号 001/002），按集展开
  if (d.players.length) {
    var eps = [];
    for (var p = 0; p < d.players.length; p++) {
      eps.push({
        season: 1,
        episode: p + 1,
        title: d.players.length > 1 ? "第 " + (p + 1) + " 段" : "正片",
        still: poster || (stills.length ? stills[0] : undefined),
      });
    }
    detail.episodes = eps;
  }

  return detail;
}

/* ---------------- 包定义 ---------------- */

definePackage({
  id: "conflux.mrds",
  title: "每日大赛",
  description: "每日大赛吃瓜短视频：20 个分类浏览、搜索、详情、多段播放（mrds66.com 主域 + mrds.com 镜像双线路）",
  author: "Minis",
  site: SITE,
  icon: HOSTS[0] + "/favicon.ico",
  version: VERSION,
  engine: 1,
  permissions: {
    // 抓取线路（主域 + 镜像）+ 图床 + 默认解密代理（imgProxy 改到别的域需同步这里）
    network: [
      SITE,
      "https://www.mrds.com",
      "https://pic.ollkqg.cn",
      "https://pic.ljsjlr.cn",
      "https://pic.utukdp.cn",
      "https://mrdsimg.113210833.xyz",
    ],
  },
  settings: [
    {
      name: "imgProxy",
      title: "封面解密代理",
      type: "text",
      default: DEFAULT_PROXY,
      description:
        "站点封面/剧照是 AES-128-CBC 密文，必须经解密代理转明文。默认已内置代理（末尾带 ?u= 或含 {url} 占位符）；留空也会回落到默认代理。",
    },
    {
      name: "allEpisodes",
      title: "展开全部分段",
      type: "boolean",
      default: true,
      description: "一帖多段视频时，详情页列出全部片段（关闭只显示第一段）",
    },
  ],
  extensions: [
    {
      type: "widget",
      id: "newest",
      title: "每日大赛",
      description: "最新爆料",
      template: "backdrop-rail",
      headerIntent: "list",
      ref: { source: "custom", id: "list:cat:mrds" },
      cache: { ttlSeconds: 900 },
      placeholderData: {
        items: [
          { ref: { source: "custom", id: "0" }, title: "每日大赛" },
          { ref: { source: "custom", id: "1" }, title: "最新爆料" },
          { ref: { source: "custom", id: "2" }, title: "实时吃瓜" },
        ],
      },
      load: makeFeedLoader("mrds"),
    },
    {
      type: "widget",
      id: "hot",
      title: "热搜吃瓜",
      description: "站内热搜事件",
      template: "poster-ranked",
      headerIntent: "list",
      ref: { source: "custom", id: "list:cat:rstt" },
      cache: { ttlSeconds: 600 },
      placeholderData: {
        items: [
          { ref: { source: "custom", id: "0" }, title: "热搜吃瓜" },
          { ref: { source: "custom", id: "1" }, title: "热点事件" },
        ],
      },
      load: makeFeedLoader("rstt"),
    },
    {
      type: "widget",
      id: "wanghong",
      title: "网红黑料",
      description: "网红翻车爆料",
      template: "poster-pager",
      headerIntent: "list",
      ref: { source: "custom", id: "list:cat:mhds" },
      cache: { ttlSeconds: 900 },
      placeholderData: {
        items: [
          { ref: { source: "custom", id: "0" }, title: "网红黑料" },
          { ref: { source: "custom", id: "1" }, title: "翻车现场" },
        ],
      },
      load: makeFeedLoader("mhds"),
    },
    {
      type: "widget",
      id: "campus",
      title: "校园学生",
      description: "校园爆料",
      template: "poster-grid",
      headerIntent: "list",
      ref: { source: "custom", id: "list:cat:xazd" },
      cache: { ttlSeconds: 1800 },
      placeholderData: {
        items: [
          { ref: { source: "custom", id: "0" }, title: "校园学生" },
          { ref: { source: "custom", id: "1" }, title: "校园爆料" },
        ],
      },
      load: makeFeedLoader("xazd"),
    },
    {
      type: "widget",
      id: "contrast",
      title: "反差泄密",
      description: "反差泄密合集",
      template: "poster-rail",
      headerIntent: "list",
      ref: { source: "custom", id: "list:cat:fctg" },
      cache: { ttlSeconds: 1800 },
      placeholderData: {
        items: [
          { ref: { source: "custom", id: "0" }, title: "反差泄密" },
          { ref: { source: "custom", id: "1" }, title: "原创泄密" },
        ],
      },
      load: makeFeedLoader("fctg"),
    },

    {
      type: "search",
      id: "main",
      title: "每日大赛搜索",
      cache: { ttlSeconds: 300 },
      search: async function (ctx, input) {
        var q = String((input && input.query) || "").trim();
        if (!q) return { items: [] };
        var page = pageOf(input && input.page);
        var res = await searchHTML(ctx, q, page);
        var st = settingsOf(ctx);
        var out = {
          items: res.items.map(function (it) {
            return feedItemToListItem(it, st);
          }),
        };
        if (page < res.lastPage && out.items.length) out.next = pageToken(page + 1);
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
        var def = slugFromRefId(input && input.ref && input.ref.id) || "mrds";
        return {
          tabs: CATS.map(function (c) {
            return { id: c.slug, title: c.title };
          }),
          default: def,
        };
      },
      load: async function (ctx, input) {
        var slug = (input && input.tab) || slugFromRefId(input && input.ref && input.ref.id) || "mrds";
        if (!catOf(slug)) slug = "mrds";
        var page = pageOf(input && input.page);
        var res = await loadFeed(ctx, slug, page);
        var st = settingsOf(ctx);
        var out = {
          items: res.items.map(function (it) {
            return feedItemToListItem(it, st);
          }),
        };
        if (page < res.lastPage && out.items.length) out.next = pageToken(page + 1);
        return out;
      },
    },

    {
      type: "detail",
      id: "main",
      title: "每日大赛详情",
      accepts: { sources: ["custom"] },
      cache: { ttlSeconds: 180 },
      load: async function (ctx, input) {
        var ref = input && input.ref;
        var id = ref && String(ref.id || "");
        if (!id || !/^\d+$/.test(id)) return null;
        var html = await fetchHTML(ctx, "/archives/" + id + "/", 180);
        if (html === null) return null;
        var d = parseDetail(html, id);
        if (!d.title) return null;
        var item = detailToItem(ctx, d);
        if (item.episodes && item.episodes.length > 1 && !settingsOf(ctx).allEpisodes) {
          item.episodes = item.episodes.slice(0, 1);
        }
        return item;
      },
    },

    {
      type: "playback",
      id: "main",
      title: "每日大赛播放",
      accepts: { sources: ["custom"] },
      cache: { ttlSeconds: 0 },
      sources: async function (ctx, input) {
        var ref = input && input.ref;
        var id = ref && String(ref.id || "");
        if (!id || !/^\d+$/.test(id)) fail("invalid_params", "缺少作品 id", false);
        // auth_key 短时效：每次 playback 重抓详情页，不吃缓存
        var html = await fetchHTML(ctx, "/archives/" + id + "/", 0);
        if (html === null) fail("not_found", "作品不存在或已下架", false);
        var d = parseDetail(html, id);
        if (!d.players.length) fail("not_found", "该内容没有可播放的视频", false);

        var idx = 0;
        var ep = input && input.episode;
        if (typeof ep === "number" && ep >= 1) idx = Math.min(Math.floor(ep), d.players.length) - 1;
        var p = d.players[idx] || d.players[0];

        var out = [];
        var seen = {};
        var lines = p.lines && p.lines.length ? p.lines : [{ name: "线路1", url: p.url }];
        for (var l = 0; l < lines.length; l++) {
          var line = lines[l];
          if (!line.url || seen[line.url]) continue;
          seen[line.url] = 1;
          out.push({
            id: "line-" + out.length,
            name: d.players.length > 1 ? "第 " + (idx + 1) + " 段 · " + (line.name || "线路" + (l + 1)) : line.name || "线路" + (l + 1),
            url: line.url,
            description: p.type === "hls" || /\.m3u8/.test(line.url) ? "HLS" : "",
            headers: {
              "User-Agent": UA,
              Referer: (liveHost || HOSTS[0]) + "/",
            },
          });
        }
        if (!out.length) fail("unavailable", "没有取到可用的播放地址", true);
        return out;
      },
    },
  ],
});
