/*
 * 51吃瓜（51cg1.com）· Conflux 扩展包
 * 数据源：站点公开 HTML（分类页 / 搜索页 / 详情页）
 * 封面与正文图为 AES-128-CBC 加密（key/iv 为 16 个 ASCII 字符），
 * App 图片管线直连只能拿到密文，必须经 settings.imgProxy 指向的解密代理。
 * 视频为直连 HLS（AES-128 标准加密），只在 playback 返回。
 */

var VERSION = "1.0.0";

// 站点主域。镜像：chigua.com（同站同 ID）。改 settings.site 可切换。
var DEFAULT_SITE = "https://51cg1.com";

var UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";

// 详情页剧照上限，避免一次返回过多图片拖慢渲染
var MAX_STILLS = 18;

// 默认解密代理。图床 pic.ksfwni.cn 与每日大赛/黑料网同源同 key，
// 复用已部署的 mrds-imgproxy（需其 host 白名单包含 ksfwni.cn）。
var DEFAULT_PROXY = "https://mrdsimg.113210833.xyz/i?u=";

// 站方真实分类（slug 取自导航，标题取自各分类页 <title> 前缀）
var CATS = [
  { slug: "wpcz", title: "今日吃瓜" },
  { slug: "whhl", title: "网红黑料" },
  { slug: "rdsj", title: "热门大瓜" },
  { slug: "mrds", title: "每日大赛" },
  { slug: "ysyl", title: "成人视频" },
  { slug: "snsn", title: "骚男骚女" },
  { slug: "rrcg", title: "人人吃瓜" },
  { slug: "xsxy", title: "学生校园" },
  { slug: "lldd", title: "伦理道德" },
  { slug: "thjx", title: "探花精选" },
  { slug: "gcjq", title: "国产视频" },
  { slug: "qubk", title: "吃瓜看戏" },
  { slug: "jpll", title: "软萌甜妹" },
  { slug: "hwcg", title: "海外吃瓜" },
  { slug: "dcbq", title: "擦边撩骚" },
  { slug: "whhj", title: "网黄合集" },
  { slug: "cbdj", title: "AI短剧" },
  { slug: "whmx", title: "明星爆料" },
  { slug: "cgxw", title: "吃瓜新闻" },
  { slug: "mrdg", title: "吃瓜榜单" },
  { slug: "qghj", title: "瓜友点播" },
  { slug: "yczq", title: "51原创" },
  { slug: "51djc", title: "51短剧" },
  { slug: "zzs", title: "性爱技巧" },
  { slug: "bkdg", title: "必看大瓜" },
  { slug: "sjb", title: "竞技吃瓜" },
  { slug: "ldcg", title: "领导干部" },
  { slug: "51hd", title: "往期活动" },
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
  var m = String(id || "").match(/^list:cat:([a-z0-9]+)$/);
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

// widget/search 的 next 必须是强类型 PageToken；list 可用同一形态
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
  var site = typeof s.site === "string" && s.site.trim() ? s.site.trim() : DEFAULT_SITE;
  if (site.charAt(site.length - 1) === "/") site = site.slice(0, -1);
  return {
    // 空字符串也兜底到默认代理：存过空值不能永远不出图
    imgProxy: (typeof s.imgProxy === "string" && s.imgProxy.trim()) || DEFAULT_PROXY,
    site: site,
    allEpisodes: s.allEpisodes !== false,
  };
}

/* 图床返回 AES 密文，App 图片管线解不了，必须经解密代理；无代理时不给图，避免裂图。 */
function imgOf(st, url) {
  if (!url || !st || !st.imgProxy) return undefined;
  var u = String(url);
  if (u.indexOf("//") === 0) u = "https:" + u;
  if (u.indexOf("http://") === 0) u = "https://" + u.slice(7);
  if (st.imgProxy.indexOf("{url}") >= 0) {
    return st.imgProxy.replace("{url}", encodeURIComponent(u));
  }
  return st.imgProxy + encodeURIComponent(u);
}

function webHeaders(site, refPath) {
  return {
    "User-Agent": UA,
    Accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "zh-CN,zh;q=0.9",
    Referer: site + (refPath || "/"),
  };
}

async function fetchHTML(ctx, path, ttl) {
  var st = settingsOf(ctx);
  var res;
  try {
    res = await ctx.http.get(st.site + path, {
      headers: webHeaders(st.site),
      timeoutMs: 20000,
      cacheTtlSeconds: ttl,
    });
  } catch (e) {
    fail("unavailable", "51吃瓜连接失败：" + (e && e.message ? e.message : "网络异常"), true);
  }
  if (!res) fail("unavailable", "51吃瓜无响应", true);
  var s = res.status;
  if (s >= 200 && s < 300) {
    var d = res.data;
    if (typeof d === "string") return d;
    if (d === null || d === undefined) return "";
    return String(d);
  }
  if (s === 404) return null;
  if (s === 403) fail("unavailable", "51吃瓜拒绝访问（可能触发了站点风控）", false);
  if (s === 429) fail("rate_limited", "51吃瓜限流，稍后再试", true);
  if (s >= 500) fail("unavailable", "51吃瓜服务异常（HTTP " + s + "）", true);
  fail("unavailable", "51吃瓜请求失败（HTTP " + s + "）", false);
}

/* ---------------- 列表页解析 ---------------- */

// 站方分页：分类 /category/{slug}/{N}/，搜索 /search/{kw}/{N}/
// 总页数在 <span class="page-info"> 3/54 </span>；缺省视为单页
function lastPageOf(text) {
  var m = text.match(/page-info"[^>]*>\s*(\d+)\s*\/\s*(\d+)/);
  if (m) {
    var n = parseInt(m[2], 10);
    if (n >= 1) return n;
  }
  var m2 = text.match(/data-num="(\d+)"/);
  if (m2) {
    var k = parseInt(m2[1], 10);
    if (k >= 1) return k;
  }
  return 1;
}

function parseFeed(html) {
  // 不能先剥 <script>：封面/懒加载地址可能藏在脚本里（本站封面在 x-bg-loader-url 属性）
  var text = String(html || "").replace(/<style[\s\S]*?<\/style>/g, "");
  var blocks = text.match(/<article\b[\s\S]*?<\/article>/g) || [];
  if (!blocks.length) {
    // 兜底：部分模板没有 article 包裹，按卡片切
    blocks = text.split(/<div class="post-card"/).slice(1);
  }
  var items = [];
  var seen = {};
  for (var i = 0; i < blocks.length; i++) {
    var seg = blocks[i];
    if (/class="[^"]*ad-item[^"]*"/.test(seg.slice(0, 160))) continue;
    var href = seg.match(/href="[^"]*\/archives\/(\d+)\/"/) || seg.match(/\/archives\/(\d+)\//);
    if (!href) continue;
    var id = href[1];
    if (seen[id]) continue;
    var tm =
      seg.match(/class="post-card-title"[^>]*>([\s\S]*?)<\/h2>/) ||
      seg.match(/<h2[^>]*>([\s\S]*?)<\/h2>/) ||
      seg.match(/itemprop="headline"[^>]*>([\s\S]*?)</);
    var title = tm ? stripTags(tm[1]) : "";
    if (!title) continue;
    seen[id] = 1;
    // 站方懒加载属性前缀会漂移：x-bg-loader-url / z-bg-loader-url / z-image-loader-url 都实测出现过
    var img =
      seg.match(/[a-z]-bg-loader-url="([^"]+)"/) ||
      seg.match(/[a-z]-image-loader-url="([^"]+)"/) ||
      seg.match(/loadBannerDirect\(\s*['"]([^'"]+)['"]/) ||
      seg.match(/<img[^>]+src="(https?:\/\/[^"]+)"[^>]*>/);
    // 主题自带的图标/占位图不能当封面
    if (img && /\/usr\/themes\/|\/images\//.test(img[1])) img = null;
    var dm = seg.match(/itemprop="datePublished"[^>]*datetime="([^"]+)"/);
    var tags = [];
    var tagRe = /<span class="post-card-tag">([^<]*)<\/span>/g;
    var tg;
    while ((tg = tagRe.exec(seg))) {
      var t = stripTags(tg[1]);
      if (t) tags.push(t);
    }
    var cm = seg.match(/itemprop="commentCount"[^>]*>(\d+)</);
    items.push({
      id: id,
      title: title,
      thumb: img ? decodeEntities(img[1]) : "",
      date: dm ? dm[1].slice(0, 10) : "",
      tags: uniq(tags),
      comments: cm ? parseInt(cm[1], 10) : 0,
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
  if (it.comments) sub.push(it.comments + " 评论");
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

// data-config='{...}' 用括号配对扫描，避免 JSON 内含转义引号时被正则截断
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
        if (u && u.url) lines.push({ name: u.name || u.title || "线路" + (k + 1), url: u.url });
      }
    }
    var main = v.url || "";
    if (main && !lines.length) lines.push({ name: "线路1", url: main });
    if (!main && lines.length) main = lines[0].url;
    if (!main) continue;
    players.push({ url: main, pic: v.pic || "", type: v.type || "", lines: lines });
  }
  return players;
}

// 从 <div class="post-content"...> 起按 div 深度扫到配对的结束位置，只取正文
function postBodyOf(html) {
  var i = html.indexOf('<div class="post-content"');
  if (i < 0) i = html.indexOf("post-content");
  if (i < 0) return "";
  var j = i;
  var depth = 0;
  var re = /<div\b|<\/div>/g;
  re.lastIndex = i;
  var m;
  while ((m = re.exec(html))) {
    if (m[0] === "<div") depth++;
    else {
      depth--;
      if (depth === 0) return html.slice(i, m.index + 6);
    }
    j = m.index;
  }
  return html.slice(i, Math.min(html.length, i + 200000));
}

function parseDetail(html, id) {
  var h1 = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/);
  var title = h1 ? stripTags(h1[1]) : "";

  var dm = html.match(/itemprop="datePublished"[^>]*(?:content|datetime)="([^"]+)"/);
  var date = dm ? dm[1].slice(0, 10) : "";
  if (!date) {
    var tm = html.match(/<time[^>]*>([^<]*)<\/time>/);
    if (tm) {
      var mm = stripTags(tm[1]).match(/(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})/);
      if (mm) date = mm[1] + "-" + ("0" + mm[2]).slice(-2) + "-" + ("0" + mm[3]).slice(-2);
    }
  }

  var author = "";
  var am = html.match(/\/author\/\d+\/">([^<]+)</);
  if (am) author = stripTags(am[1]);

  // 分类：post-meta 里的 /category/{slug}/ 链接
  var cats = [];
  var metaAt = html.indexOf('class="post-meta"');
  var scope = metaAt >= 0 ? html.slice(metaAt, metaAt + 3000) : html.slice(0, 4000);
  var cRe = /\/category\/([a-z0-9]+)\/"[^>]*>([^<]*)</g;
  var cm;
  while ((cm = cRe.exec(scope))) {
    var cname = stripTags(cm[2]);
    if (cname && cats.indexOf(cname) < 0) cats.push(cname);
  }

  // 标签：meta keywords + data-video_tag_name
  var kw = (html.match(/<meta name="keywords" content="([^"]*)"/) || [])[1] || "";
  var tagNames = (html.match(/data-video_tag_name="([^"]*)"/) || [])[1] || "";
  var tags = [];
  if (kw) tags = tags.concat(kw.split(","));
  if (tagNames) tags = tags.concat(tagNames.split(","));
  tags = uniq(
    tags
      .map(function (t) {
        return stripTags(t).trim();
      })
      .filter(function (t) {
        return t && t.length <= 20 && t !== "51吃瓜网" && t !== "51吃瓜";
      })
  );

  var desc = (html.match(/property="og:description"[^>]*content="([^"]*)"/) || [])[1] || "";

  var body = postBodyOf(html);
  var stills = [];
  var iRe = /z-image-loader-url="([^"]+)"/g;
  var im;
  while ((im = iRe.exec(body))) stills.push(decodeEntities(im[1]));
  if (!stills.length) {
    var fallbackRe = /(?:x-image-loader-url|x-bg-loader-url)="([^"]+)"/g;
    while ((im = fallbackRe.exec(body))) stills.push(decodeEntities(im[1]));
  }

  var text = body ? stripTags(body.replace(/<script[\s\S]*?<\/script>/g, "")) : "";
  if (!desc && text) desc = text.slice(0, 200);

  return {
    id: String(id),
    title: title,
    date: date,
    author: author,
    cats: cats,
    tags: tags,
    description: desc ? decodeEntities(desc) : "",
    stills: uniq(stills),
    players: parsePlayers(html),
  };
}

/* ---------------- 数据映射 ---------------- */

function detailToItem(ctx, d) {
  var st = settingsOf(ctx);
  var cover = (d.players[0] && d.players[0].pic) || d.stills[0] || "";

  var detail = {
    ref: { source: "custom", id: d.id },
    title: d.title || "51吃瓜 #" + d.id,
  };

  var sub = [];
  if (d.date) sub.push(d.date);
  if (d.author) sub.push(d.author);
  if (sub.length) detail.subtitle = sub.join(" · ");
  if (d.description) detail.description = d.description.slice(0, 400);

  var genres = [];
  for (var g = 0; g < d.cats.length && genres.length < 2; g++) genres.push(d.cats[g]);
  for (var t = 0; t < d.tags.length && genres.length < 3; t++) {
    if (genres.indexOf(d.tags[t]) < 0) genres.push(d.tags[t]);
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

  // 一帖多个 dplayer 是真实分段（data-video_id 尾号 001/002），按集展开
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
  id: "conflux.cg51",
  title: "51吃瓜",
  description: "51吃瓜网（51cg1.com）：28 个分类浏览、搜索、图文详情与多段 HLS 播放",
  author: "Minis",
  site: DEFAULT_SITE,
  icon: DEFAULT_SITE + "/favicon.ico",
  version: VERSION,
  engine: 1,
  permissions: {
    // 站点本体（主域 + 镜像）+ 图床 + 默认解密代理
    network: [
      "https://51cg1.com",
      "https://chigua.com",
      "https://pic.ksfwni.cn",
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
        "站点封面/正文图是 AES-128-CBC 密文，必须经解密代理转明文。默认已内置；末尾带 ?u= 或含 {url} 占位符。留空也会回落到默认代理。",
    },
    {
      name: "site",
      title: "站点域名",
      type: "text",
      default: DEFAULT_SITE,
      description: "默认 51cg1.com（镜像 chigua.com）。换域名需同时在包 permissions 里声明。",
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
      id: "today",
      title: "今日吃瓜",
      description: "全网最新爆料",
      template: "backdrop-rail",
      headerIntent: "list",
      ref: { source: "custom", id: "list:cat:wpcz" },
      cache: { ttlSeconds: 600 },
      placeholderData: {
        items: [
          { ref: { source: "custom", id: "0" }, title: "今日吃瓜" },
          { ref: { source: "custom", id: "1" }, title: "最新爆料" },
          { ref: { source: "custom", id: "2" }, title: "实时热搜" },
        ],
      },
      load: makeFeedLoader("wpcz"),
    },
    {
      type: "widget",
      id: "mrds",
      title: "每日大赛",
      description: "瓜友投稿大赛",
      template: "poster-pager",
      headerIntent: "list",
      ref: { source: "custom", id: "list:cat:mrds" },
      cache: { ttlSeconds: 900 },
      placeholderData: {
        items: [
          { ref: { source: "custom", id: "0" }, title: "每日大赛" },
          { ref: { source: "custom", id: "1" }, title: "投稿大赛" },
        ],
      },
      load: makeFeedLoader("mrds"),
    },
    {
      type: "widget",
      id: "hot",
      title: "热门大瓜",
      description: "网红热点爆料",
      template: "poster-grid",
      headerIntent: "list",
      ref: { source: "custom", id: "list:cat:rdsj" },
      cache: { ttlSeconds: 900 },
      placeholderData: {
        items: [
          { ref: { source: "custom", id: "0" }, title: "热门大瓜" },
          { ref: { source: "custom", id: "1" }, title: "热点爆料" },
        ],
      },
      load: makeFeedLoader("rdsj"),
    },
    {
      type: "widget",
      id: "wanghong",
      title: "网红黑料",
      description: "主播翻车现场",
      template: "poster-ranked",
      headerIntent: "list",
      ref: { source: "custom", id: "list:cat:whhl" },
      cache: { ttlSeconds: 900 },
      placeholderData: {
        items: [
          { ref: { source: "custom", id: "0" }, title: "网红黑料" },
          { ref: { source: "custom", id: "1" }, title: "翻车现场" },
        ],
      },
      load: makeFeedLoader("whhl"),
    },
    {
      type: "widget",
      id: "adult",
      title: "成人视频",
      description: "91 与福利视频",
      template: "poster-rail",
      headerIntent: "list",
      ref: { source: "custom", id: "list:cat:ysyl" },
      cache: { ttlSeconds: 1800 },
      placeholderData: {
        items: [
          { ref: { source: "custom", id: "0" }, title: "成人视频" },
          { ref: { source: "custom", id: "1" }, title: "福利合集" },
        ],
      },
      load: makeFeedLoader("ysyl"),
    },

    {
      type: "search",
      id: "main",
      title: "51吃瓜搜索",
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
      title: "全部频道",
      style: "backdrop-grid",
      accepts: { sources: ["custom"] },
      search: { id: "main" },
      cache: { ttlSeconds: 600 },
      tabs: async function (ctx, input) {
        var def = slugFromRefId(input && input.ref && input.ref.id) || "wpcz";
        return {
          tabs: CATS.map(function (c) {
            return { id: c.slug, title: c.title };
          }),
          default: def,
        };
      },
      load: async function (ctx, input) {
        var slug =
          (input && input.tab) || slugFromRefId(input && input.ref && input.ref.id) || "wpcz";
        if (!catOf(slug)) slug = "wpcz";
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
      title: "51吃瓜详情",
      accepts: { sources: ["custom"] },
      cache: { ttlSeconds: 120 },
      load: async function (ctx, input) {
        var ref = input && input.ref;
        var id = ref && String(ref.id || "");
        if (!id || !/^\d+$/.test(id)) return null;
        var html = await fetchHTML(ctx, "/archives/" + id + "/", 120);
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
      title: "51吃瓜播放",
      accepts: { sources: ["custom"] },
      cache: { ttlSeconds: 0 },
      sources: async function (ctx, input) {
        var ref = input && input.ref;
        var id = ref && String(ref.id || "");
        if (!id || !/^\d+$/.test(id)) fail("invalid_params", "缺少作品 id", false);
        // m3u8 的 auth_key 短时效：每次 playback 重抓详情页，不吃缓存
        var st = settingsOf(ctx);
        var html = await fetchHTML(ctx, "/archives/" + id + "/", 0);
        if (html === null) fail("not_found", "作品不存在或已下架", false);
        var d = parseDetail(html, id);
        if (!d.players.length) fail("not_found", "该内容没有可播放的视频", false);

        var idx = 0;
        var ep = input && input.episode;
        if (typeof ep === "number" && ep >= 1) {
          idx = Math.min(Math.floor(ep), d.players.length) - 1;
        }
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
            name:
              d.players.length > 1
                ? "第 " + (idx + 1) + " 段 · " + (line.name || "线路" + (l + 1))
                : line.name || "线路" + (l + 1),
            url: line.url,
            description: p.type === "hls" || /\.m3u8/.test(line.url) ? "HLS" : "",
            headers: {
              "User-Agent": UA,
              Referer: st.site + "/",
            },
          });
        }
        if (!out.length) fail("unavailable", "没有取到可用的播放地址", true);
        return out;
      },
    },
  ],
});
