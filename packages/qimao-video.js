/* 七猫短剧·漫剧 — Conflux engine 1
 * 数据源来自用户提供的七猫四合一书源；仅保留视频，两库不混入小说/听书。
 * HTTP GET/check/parseData/fail完整调用家族复用黄果3.5.0，依赖见contract-audit.md。
 * 无存储/DOM/加密/后台任务；无自动重试；临时流地址只在 sources 返回。
 */
var DEFAULT_API_BASE = "https://qm.neeao.dpdns.org";
var VERSION = "1.0.1";
var CATEGORIES = {"drama":[["0","推荐"],["480","闪婚"],["812","真假千金"],["16","虐恋"],["624","豪门总裁"],["715","追妻火葬场"],["1294","女性成长"],["1273","都市情感"],["373","穿越"],["400","逆袭"],["795","复仇"],["21","甜宠"],["670","家庭"],["1272","古装"],["571","都市"],["784","重生"],["590","乡村"],["716","打脸虐渣"],["27","悬疑"],["1293","伦理"],["718","婚姻"],["570","奇幻"],["1286","玄幻仙侠"],["527","战神"],["790","权谋"],["724","职场"],["572","年代"],["558","马甲"],["36","赘婿"],["402","强者回归"],["1296","小人物"],["793","搞笑"],["342","宅斗"],["787","系统"],["1290","社会话题"],["464","欢喜冤家"],["1202","后悔流"],["799","扮猪吃虎"],["1295","娱乐明星"],["708","女强"],["492","致富"],["573","民国"],["1269","神医"],["1288","青春校园"],["524","先婚后爱"],["1297","银发"],["338","穿书"],["723","商战"],["343","宫斗"],["727","异能"],["1299","高手下山"],["576","古代"],["37","神豪"],["467","破镜重圆"],["545","团宠"],["712","替身"],["1383","志怪"],["617","女帝"],["776","现代言情"],["371","武侠"],["1287","灵异"],["726","金手指"],["526","脑洞"],["1291","种田经商"],["566","玄幻"],["556","末世"],["1258","偷听心声"],["577","架空历史"],["594","科幻"],["719","暗恋"],["777","古代言情"],["972","大女主"],["671","修仙"],["12","现实题材"],["1300","奔跑吧推荐"],["568","异界"],["828","双重生"],["89","女总裁"],["47","鉴宝"],["156","医生"],["909","相亲"],["465","青梅竹马"],["1251","失忆"],["3","轻松"],["300","美食"],["117","嫡女"],["792","将军"],["894","囤物资"],["1345","久别重逢"],["62","皇帝"],["113","公主"],["958","外卖员"],["622","明星"],["107","王妃"],["732","丧尸"],["855","科技"],["345","随身空间"],["791","励志"],["128","太子"],["814","读心术"],["125","王爷"],["106","皇后"],["721","一见钟情"],["483","逃婚"],["419","直播"],["1248","双向救赎"],["756","神话"],["161","律师"],["740","推理"],["1203","通古今"],["118","庶女"],["612","世子"],["188","特工"],["973","主母"],["17","治愈"],["533","强强"],["717","二婚"],["741","探险"],["191","女配"],["564","开局流"],["797","反派"],["317","种田"],["609","皇子"],["1223","草根崛起"],["778","幻想言情"],["788","天才"],["817","锦鲤"],["706","女扮男装"],["730","基建"],["610","摄政王"],["638","主播"],["423","御兽"],["713","姐弟恋"]],"animated":[["0","推荐"],["1272","古装"],["373","穿越"],["400","逆袭"],["784","重生"],["1286","玄幻仙侠"],["571","都市"],["787","系统"],["716","打脸虐渣"],["556","末世"],["572","年代"],["726","金手指"],["27","悬疑"],["1273","都市情感"],["492","致富"],["570","奇幻"],["21","甜宠"],["795","复仇"],["727","异能"],["342","宅斗"],["790","权谋"],["590","乡村"],["338","穿书"],["624","豪门总裁"],["576","古代"],["671","修仙"],["894","囤物资"],["526","脑洞"],["566","玄幻"],["1287","灵异"],["423","御兽"],["16","虐恋"],["670","家庭"],["317","种田"],["598","爽文"],["345","随身空间"],["732","丧尸"],["1296","小人物"],["715","追妻火葬场"],["799","扮猪吃虎"],["524","先婚后爱"],["796","废柴"],["17","治愈"],["617","女帝"],["300","美食"],["464","欢喜冤家"],["527","战神"],["573","民国"],["599","恐怖"],["734","网游"],["776","现代言情"],["1202","后悔流"],["712","替身"],["568","异界"],["1203","通古今"],["1249","萌宠"],["793","搞笑"],["545","团宠"],["1295","娱乐明星"],["972","大女主"],["812","真假千金"],["1251","失忆"],["1","热血"],["577","架空历史"],["1288","青春校园"],["600","烧脑"],["883","都市脑洞"],["945","多女主"],["467","破镜重圆"],["828","双重生"],["791","励志"],["558","马甲"],["1258","偷听心声"],["1269","神医"],["402","强者回归"],["357","娱乐圈"],["327","盗墓"],["777","古代言情"],["1290","社会话题"],["1293","伦理"],["1294","女性成长"],["586","大明"],["724","职场"],["113","公主"],["62","皇帝"],["47","鉴宝"],["37","神豪"],["36","赘婿"],["706","女扮男装"],["3","轻松"],["718","婚姻"],["735","游戏"],["117","嫡女"],["730","基建"],["612","世子"],["744","长生流"],["564","开局流"],["756","神话"],["792","将军"],["72","剑道"],["371","武侠"],["740","推理"],["622","明星"],["708","女强"],["565","签到"],["483","逃婚"],["778","幻想言情"],["128","太子"],["1285","万物沟通"],["557","无限流"],["528","进化"],["156","医生"],["733","机甲"],["530","吞噬"],["125","王爷"],["594","科幻"],["741","探险"],["855","科技"],["723","商战"],["465","青梅竹马"],["107","王妃"],["1345","久别重逢"],["312","争霸"],["958","外卖员"],["592","军事"],["609","皇子"],["92","校花"],["840","高武"],["909","相亲"],["954","多重人格"],["427","武魂"],["814","读心术"],["1248","双向救赎"],["191","女配"],["403","灵气复苏"],["343","宫斗"],["717","二婚"],["106","皇后"],["419","直播"],["1297","银发"],["1383","志怪"],["307","诸天万界"],["797","反派"]]};
// 包内分类用二元组压缩；仅初始化一次，对外仍返回原有{id,title}对象。
var CATEGORY_IDS = {drama:{},animated:{}};
Object.keys(CATEGORIES).forEach(function(mode) {
  CATEGORIES[mode] = CATEGORIES[mode].map(function(pair) {
    CATEGORY_IDS[mode]["$" + pair[0]] = true;
    return {id:pair[0],title:pair[1]};
  });
});
function fail(code, message, retryable) {
  var payload = { code: code, message: message, retryable: !!retryable };
  if (typeof ExtensionError === "function") { throw new ExtensionError(payload); }
  var e = new Error(message); e.code = code; e.retryable = !!retryable; throw e;
}
function parseData(res) {
  var data = res && res.data;
  if (typeof data === "string") {
    try { data = JSON.parse(data); }
    catch (e) { fail("unavailable", "上游返回了无法解析的数据格式", true); }
  }
  return data;
}
function check(res, allow404, allowGone) {
  if (!res) fail("unavailable", "服务无响应，请检查网络", true);
  var s = res.status;
  if (s >= 200 && s < 300) return parseData(res);
  if (s === 404 && allow404) return null;
  if (s === 410 && allowGone) return null;
  if (s === 404) fail("not_found", "找不到该作品或内容", false);
  if (s === 429) fail("rate_limited", "请求过于频繁，请稍后再试", true);
  if (s === 400 || s === 422) fail("invalid_params", "请求参数无效", false);
  fail("unavailable", "七猫内容接口暂时不可用 (HTTP " + s + ")", true);
}
function getApiBase(ctx) { return DEFAULT_API_BASE; }
async function apiGet(ctx, path, query, opts) {
  opts = opts || {};
  var base = getApiBase(ctx);
  var url = base + path;
  var res = await ctx.http.get(url, {
    headers: {
      "User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)",
      Accept: "application/json",
      Referer: base + "/",
    },
    query: query || undefined,
    timeoutMs: opts.timeoutMs || 15000,
    cacheTtlSeconds: opts.cacheTtlSeconds,
  });
  return check(res, opts.allow404, opts.allowGone);
}
async function api(ctx, path, query, opts) {
  var json;
  try { json = await apiGet(ctx, path, query, opts); }
  catch (e) {
    if (e && /^(invalid_params|not_found|rate_limited|unavailable|internal)$/.test(e.code || "") && typeof e.retryable === "boolean") throw e;
    fail("unavailable", "七猫内容接口连接失败，请稍后重试", true);
  }
  if (json === null && opts && opts.allow404) return null;
  if (!json || typeof json !== "object" || Array.isArray(json)) fail("unavailable", "七猫接口响应格式异常", true);
  if (String(json.code) !== "0") {
    var code = Number(json.code);
    if (code === 404) {
      if (opts && opts.allow404) return null;
      fail("not_found", "该作品或分集不存在", false);
    }
    if (code === 429) fail("rate_limited", "七猫接口限流，请稍后再试", true);
    fail("unavailable", "七猫接口返回业务错误（" + String(json.code || "未知") + "）", true);
  }
  if (!json.data || typeof json.data !== "object") fail("unavailable", "七猫接口缺少data数据", true);
  if (Array.isArray(json.data.failed) && json.data.failed.length) fail("unavailable", "七猫上游检索失败，请稍后再试", true);
  return json.data;
}
function txt(v) { return v == null ? "" : String(v).trim(); }
function image(v) { var s = txt(v); return /^https?:\/\/[^\s]+$/i.test(s) ? s : undefined; }
function isMode(v) { return v === "drama" || v === "animated"; }
function label(m) { return m === "animated" ? "漫剧" : "短剧"; }
function integer(v, max) { var n = Number(v); return isFinite(n) && n >= 1 && n === Math.floor(n) && n <= max ? n : 0; }
function pageNumber(p) {
  if (p == null) return 1;
  var n = typeof p === "number" ? p : p.page;
  var v = integer(n, 100000);
  if (!v) fail("invalid_params", "分页参数无效", false);
  return v;
}
function mediaRef(id, ep) { return {source:"custom", id:"qmvideo:" + id + (ep ? ":ep:" + ep : ""), mediaType:"tv"}; }
function parseRef(ref) {
  if (!ref || ref.source !== "custom") return null;
  var m = txt(ref.id).match(/^qmvideo:([1-9][0-9]*)(?::ep:([1-9][0-9]*))?$/);
  if (!m || (m[2] && !integer(m[2], 100000))) return null;
  return {id:m[1], ep:m[2] ? Number(m[2]) : 0};
}
function listMode(ref) { var m = ref && txt(ref.id).match(/^qmlist:(drama|animated)$/); return ref && ref.source === "custom" && m ? m[1] : ""; }
function items(rows, mode) {
  if (!Array.isArray(rows)) fail("unavailable", "七猫列表格式异常", true);
  var seen = {}, out = [];
  rows.forEach(function(r) {
    var id = r && txt(r.id);
    if (!r || r.t !== "video" || !/^[1-9][0-9]*$/.test(id) || !txt(r.title) || seen[id]) return;
    if ((r.kind === "漫剧" && mode === "drama") || (r.kind === "短剧" && mode === "animated")) return;
    seen[id] = true;
    var cover = image(r.cover), count = integer(r.episodes, 100000), kind = txt(r.kind) || label(mode);
    out.push({ref:mediaRef(id), title:txt(r.title), subtitle:kind + (count ? " · " + count + "集" : ""),
      overview:txt(r.intro), genre:kind, images:{poster:cover,backdrop:cover}, intent:"detail"});
  });
  return out;
}
async function category(ctx, mode, tag, page) {
  if (!isMode(mode)) fail("invalid_params", "未知视频类型", false);
  if (CATEGORY_IDS[mode]["$" + txt(tag)] !== true) tag = "0";
  var p = pageNumber(page);
  var d = await api(ctx, "/api/aggregate/list", {t:"video",kind:"category",mode:mode,id:tag,page:p}, {cacheTtlSeconds:120});
  var out = {items:items(d.items, mode)};
  if ((d.hasMore === true || d.hasMore === 1 || d.hasMore === "true") && out.items.length) out.next = {type:"page",page:p + 1};
  return out;
}
async function search(ctx, input) {
  var q = txt(input.query);
  if (!q) return {items:[]};
  var selected = txt(input.params && input.params.mode) || "both";
  if (selected !== "both" && !isMode(selected)) fail("invalid_params", "搜索范围无效", false);
  var modes = selected === "both" ? ["drama","animated"] : [selected];
  var p = pageNumber(input.page), out = [], seen = {}, hasMore = false;
  // 有界两请求，串行避免无必要并发；每个模式真分页，不使用all。
  for (var i = 0; i < modes.length; i++) {
    var mode = modes[i];
    var d = await api(ctx, "/api/aggregate/search", {keyword:q,page:p,mode:mode}, {cacheTtlSeconds:60});
    var mapped = items(d.items, mode);
    mapped.forEach(function(r) { if (!seen[r.ref.id]) { seen[r.ref.id] = true; out.push(r); } });
    // aggregate/search 没有hasMore；空页终止，不能把total(当页条数)当总数。
    if (mapped.length && d.hasMore !== false) hasMore = true;
  }
  var result = {items:out};
  if (hasMore) result.next = {type:"page",page:p + 1};
  return result;
}
async function detail(ctx, input) {
  var ref = parseRef(input.ref);
  if (!ref) return null;
  var d = await api(ctx, "/api/aggregate/detail", {t:"video",id:ref.id}, {allow404:true,cacheTtlSeconds:60});
  if (!d) return null;
  if (d.t !== "video" || txt(d.id) !== ref.id || !txt(d.title)) fail("unavailable", "七猫详情数据不完整", true);
  var toc = await api(ctx, "/api/aggregate/toc", {t:"video",id:ref.id}, {cacheTtlSeconds:60});
  if (!Array.isArray(toc.chapters)) fail("unavailable", "七猫目录数据格式异常", true);
  var cover = image(d.cover), seen = {}, episodes = [];
  toc.chapters.forEach(function(ch) {
    if (!ch) return;
    var ep = integer(ch.id,100000);
    // 源目录的url也是身份约束：同剧ID与ep必须一致，不信任任意外部URL。
    var u = txt(ch.url), idMatch = u.match(/[?&]id=([0-9]+)(?:&|$)/), epMatch = u.match(/[?&]ep=([0-9]+)(?:&|$)/);
    if (!ep || !idMatch || idMatch[1] !== ref.id || !epMatch || Number(epMatch[1]) !== ep || seen[ep]) return;
    seen[ep] = true;
    episodes.push({season:1,episode:ep,title:txt(ch.name) || "第"+ep+"集",ref:mediaRef(ref.id,ep),still:cover});
  });
  episodes.sort(function(a,b) { return a.episode-b.episode; });
  if (toc.chapters.length && !episodes.length) fail("unavailable", "七猫目录缺少有效分集", true);
  var kind = txt(d.kind) || "短剧·漫剧";
  return {ref:mediaRef(ref.id),title:txt(d.title),subtitle:kind+" · "+episodes.length+"集",overview:txt(d.intro),
    genre:kind,genres:[{id:kind,title:kind}],images:{poster:cover,backdrop:cover,detailPoster:cover,stills:cover?[cover]:[]},episodes:episodes};
}
async function playback(ctx, input) {
  var ref = parseRef(input.ref);
  if (!ref) return [];
  var provided = input.episode;
  if (provided && typeof provided === "object") provided = provided.episode;
  var ep = ref.ep || (provided == null ? 1 : integer(provided,100000));
  if (!ep) fail("invalid_params", "集号必须为正整数", false);
  if (input.season != null && Number(input.season) !== 1) fail("invalid_params", "该作品只有第一季", false);
  var d = await api(ctx, "/api/aggregate/content", {t:"video",id:ref.id,ep:ep}, {cacheTtlSeconds:0});
  if (d.t !== "video" || txt(d.id) !== ref.id || Number(d.ep) !== ep) fail("unavailable", "七猫返回了不匹配的分集", true);
  var url = txt(d.content);
  if (!url) {
    var reason = txt(d.reason).replace(/<[^>]*>/g, "").slice(0,160);
    if (reason) fail("unavailable", "该分集暂无播放地址："+reason, false);
    return [];
  }
  // 签名不截断、不解码、不缓存；仅接受原生媒体文件，拒绝HTML/脚本地址。
  if (!/^https?:\/\/[^\s]+\.(?:m3u8|mp4)(?:[?#][^\s]*)?$/i.test(url)) fail("unavailable", "七猫未返回有效的媒体地址", true);
  return [{id:"qimao-original",name:"七猫直连",url:url,description:"第"+ep+"集",player:"system"}];
}
definePackage({
 id:"conflux.qimao-video",title:"七猫短剧·漫剧",version:"1.0.1",engine:1,
 description:"短剧与漫剧双入口，完整分类、统一搜索、详情选集与原生播放。使用原书源的第三方内容接口；不含小说或听书。",
 author:"Minis",site:"https://qm.neeao.dpdns.org",icon:"https://maxbo718.github.io/conflux-subscribe/icons/qimao-video.png",
 permissions:{network:["https://qm.neeao.dpdns.org"]},settings:[],extensions:[
{"type":"widget","id":"drama","title":"七猫短剧","template":"poster-pager","families":["extraLarge"],"headerIntent":"list","ref":{"source":"custom","id":"qmlist:drama"},"params":[],"cache":{"ttlSeconds":120},"placeholderData":{"items":[{"ref":{"source":"custom","id":"qmvideo:29653","mediaType":"tv"},"title":"代号深空：极限迫降","genre":"短剧","images":{"poster":"https://cdn.wtzw.com/bookimg/public/images/playlet_cover/cover/100036/1k88e9dd4iWGMfNDxX7GAE.JPEG?x-oss-process=image/resize,m_fixed,w_330/quality,q_80","backdrop":"https://cdn.wtzw.com/bookimg/public/images/playlet_cover/cover/100036/1k88e9dd4iWGMfNDxX7GAE.JPEG?x-oss-process=image/resize,m_fixed,w_330/quality,q_80"},"intent":"detail"},{"ref":{"source":"custom","id":"qmvideo:22689","mediaType":"tv"},"title":"七纸婚书","genre":"短剧","images":{"poster":"https://cdn.wtzw.com/bookimg/public/images/playlet_cover/cover/100043/692e858160e3b.jpg?x-oss-process=image/resize,m_fixed,w_330/quality,q_80","backdrop":"https://cdn.wtzw.com/bookimg/public/images/playlet_cover/cover/100043/692e858160e3b.jpg?x-oss-process=image/resize,m_fixed,w_330/quality,q_80"},"intent":"detail"},{"ref":{"source":"custom","id":"qmvideo:26634","mediaType":"tv"},"title":"财神下凡尘，助我逆袭变首富","genre":"短剧","images":{"poster":"https://cdn.wtzw.com/bookimg/public/images/playlet_cover/cover/100081/6a602e8d0fefe.jpg?x-oss-process=image/resize,m_fixed,w_330/quality,q_80","backdrop":"https://cdn.wtzw.com/bookimg/public/images/playlet_cover/cover/100081/6a602e8d0fefe.jpg?x-oss-process=image/resize,m_fixed,w_330/quality,q_80"},"intent":"detail"},{"ref":{"source":"custom","id":"qmvideo:20593","mediaType":"tv"},"title":"心中的日月","genre":"短剧","images":{"poster":"https://cdn.wtzw.com/bookimg/public/images/playlet_cover/cover/100050/6aed754da76da.jpg?x-oss-process=image/resize,m_fixed,w_330/quality,q_80","backdrop":"https://cdn.wtzw.com/bookimg/public/images/playlet_cover/cover/100050/6aed754da76da.jpg?x-oss-process=image/resize,m_fixed,w_330/quality,q_80"},"intent":"detail"},{"ref":{"source":"custom","id":"qmvideo:22443","mediaType":"tv"},"title":"我有吹牛成真系统第3番","genre":"短剧","images":{"poster":"https://cdn.wtzw.com/bookimg/public/images/playlet_cover/cover/100061/68f75704f09e5.jpg?x-oss-process=image/resize,m_fixed,w_330/quality,q_80","backdrop":"https://cdn.wtzw.com/bookimg/public/images/playlet_cover/cover/100061/68f75704f09e5.jpg?x-oss-process=image/resize,m_fixed,w_330/quality,q_80"},"intent":"detail"},{"ref":{"source":"custom","id":"qmvideo:2096","mediaType":"tv"},"title":"一代圣手：从离婚后崛起","genre":"短剧","images":{"poster":"https://cdn.wtzw.com/bookimg/public/images/playlet_cover/cover/100002/6729c57a24c52.jpg?x-oss-process=image/resize,m_fixed,w_330/quality,q_80","backdrop":"https://cdn.wtzw.com/bookimg/public/images/playlet_cover/cover/100002/6729c57a24c52.jpg?x-oss-process=image/resize,m_fixed,w_330/quality,q_80"},"intent":"detail"}]},
load: async function(ctx,input) { return category(ctx,"drama","0",input.page); }
},
{"type":"widget","id":"animated","title":"七猫漫剧","template":"poster-grid","families":["medium","large"],"headerIntent":"list","ref":{"source":"custom","id":"qmlist:animated"},"params":[],"cache":{"ttlSeconds":120},"placeholderData":{"items":[{"ref":{"source":"custom","id":"qmvideo:23868","mediaType":"tv"},"title":"没有道侣就会死","genre":"漫剧","images":{"poster":"https://cdn.wtzw.com/bookimg/public/images/playlet_cover/cover/100078/6989467093534.jpg?x-oss-process=image/resize,m_fixed,w_330/quality,q_80","backdrop":"https://cdn.wtzw.com/bookimg/public/images/playlet_cover/cover/100078/6989467093534.jpg?x-oss-process=image/resize,m_fixed,w_330/quality,q_80"},"intent":"detail"},{"ref":{"source":"custom","id":"qmvideo:25942","mediaType":"tv"},"title":"深渊岛主：从创世开始无敌","genre":"漫剧","images":{"poster":"https://cdn.wtzw.com/bookimg/public/images/playlet_cover/cover/100092/6a0bd6d1842c8.jpg?x-oss-process=image/resize,m_fixed,w_330/quality,q_80","backdrop":"https://cdn.wtzw.com/bookimg/public/images/playlet_cover/cover/100092/6a0bd6d1842c8.jpg?x-oss-process=image/resize,m_fixed,w_330/quality,q_80"},"intent":"detail"},{"ref":{"source":"custom","id":"qmvideo:25201","mediaType":"tv"},"title":"玄女缚心","genre":"漫剧","images":{"poster":"https://cdn.wtzw.com/bookimg/public/images/playlet_cover/cover/100074/69cb6c3360a40.jpg?x-oss-process=image/resize,m_fixed,w_330/quality,q_80","backdrop":"https://cdn.wtzw.com/bookimg/public/images/playlet_cover/cover/100074/69cb6c3360a40.jpg?x-oss-process=image/resize,m_fixed,w_330/quality,q_80"},"intent":"detail"},{"ref":{"source":"custom","id":"qmvideo:28669","mediaType":"tv"},"title":"永远的长征","genre":"漫剧","images":{"poster":"https://cdn.wtzw.com/bookimg/public/images/playlet_cover/cover/100098/6acdc2a84dc1f.jpg?x-oss-process=image/resize,m_fixed,w_330/quality,q_80","backdrop":"https://cdn.wtzw.com/bookimg/public/images/playlet_cover/cover/100098/6acdc2a84dc1f.jpg?x-oss-process=image/resize,m_fixed,w_330/quality,q_80"},"intent":"detail"},{"ref":{"source":"custom","id":"qmvideo:24917","mediaType":"tv"},"title":"她的爱让我葬身江底","genre":"漫剧","images":{"poster":"https://cdn.wtzw.com/bookimg/public/images/playlet_cover/cover/100083/69c24b9271abb.jpg?x-oss-process=image/resize,m_fixed,w_330/quality,q_80","backdrop":"https://cdn.wtzw.com/bookimg/public/images/playlet_cover/cover/100083/69c24b9271abb.jpg?x-oss-process=image/resize,m_fixed,w_330/quality,q_80"},"intent":"detail"},{"ref":{"source":"custom","id":"qmvideo:27460","mediaType":"tv"},"title":"铁锅镇山河","genre":"漫剧","images":{"poster":"https://cdn.wtzw.com/bookimg/public/images/playlet_cover/cover/100094/6a8d0f3262a3a.jpg?x-oss-process=image/resize,m_fixed,w_330/quality,q_80","backdrop":"https://cdn.wtzw.com/bookimg/public/images/playlet_cover/cover/100094/6a8d0f3262a3a.jpg?x-oss-process=image/resize,m_fixed,w_330/quality,q_80"},"intent":"detail"}]},
load: async function(ctx,input) { return category(ctx,"animated","0",input.page); }
},
{
 type:"search",id:"search",title:"七猫短剧·漫剧搜索",
 params:[{name:"mode",title:"搜索范围",type:"select",default:"both",options:[{title:"短剧＋漫剧",value:"both"},{title:"仅短剧",value:"drama"},{title:"仅漫剧",value:"animated"}]}],
 cache:{ttlSeconds:60},search:search
}, {
 type:"list",id:"library",title:"七猫视频片库",style:"grid",accepts:{sources:["custom"]},cache:{ttlSeconds:120},search:{id:"search"},
 tabs:async function(ctx,input) { var mode=listMode(input.ref); if(!mode)return null; return {tabs:CATEGORIES[mode],default:"0"}; },
 load:async function(ctx,input) { var mode=listMode(input.ref); if(!mode)return {items:[]}; return category(ctx,mode,input.tab||"0",input.page); }
}, {
 type:"detail",id:"detail",title:"七猫视频详情",accepts:{sources:["custom"]},cache:{ttlSeconds:60},load:detail
}, {
 type:"playback",id:"playback",title:"七猫视频播放",accepts:{sources:["custom"]},cache:{ttlSeconds:0},sources:playback
}
]});

