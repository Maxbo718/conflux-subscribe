/*
 * HLS 诊断矩阵（临时测试包）
 * 目的：在 Conflux TF 版上逐个点击，定位「Invalid data found when processing input」的触发条件。
 * 每个条目对应一种流形态，播放地址全部指向同一台静态站点上的自建素材（8 秒、h264+aac、2 秒分片）。
 * 用完即删，不进入正式订阅。
 */

var VERSION = "0.1.0";
var BASE = "https://maxbo718.github.io/conflux-subscribe/test/hls";

var ITEMS = [
  { key: "ts_vod", title: "1 基准：TS + VOD(ENDLIST) + 默认 MIME", url: BASE + "/vod/plain.m3u8" },
  { key: "ts_vod_txt", title: "2 同上，但清单 MIME=text/plain", url: BASE + "/plain.m3u8.txt" },
  { key: "ts_live", title: "3 同上，但无 ENDLIST（直播形态）", url: BASE + "/live/plain.m3u8" },
  { key: "aes_same", title: "4 AES-128，key 同主机", url: BASE + "/aes/plain.m3u8" },
  { key: "aes_cross", title: "5 AES-128，key 跨主机(jsdelivr)", url: BASE + "/aesx/plain.m3u8" },
  { key: "fmp4", title: "6 fMP4 + EXT-X-MAP（VOD）", url: BASE + "/fmp4/plain.m3u8" },
  { key: "hevc", title: "7 HEVC(hvc1) + TS + VOD", url: BASE + "/hevc/plain.m3u8" },
  { key: "mp4", title: "8 对照：渐进式 MP4", url: BASE + "/movie.mp4" },
];

function find(key) {
  for (var i = 0; i < ITEMS.length; i++) if (ITEMS[i].key === key) return ITEMS[i];
  return null;
}

function toItem(it) {
  return { id: it.key, title: it.title, cover: "", ref: { key: it.key } };
}

definePackage({
  id: "test.hlsmatrix",
  title: "HLS 诊断矩阵",
  description: "临时测试包：8 种流形态各一条，用于定位播放器失败条件",
  author: "Minis",
  site: BASE,
  version: VERSION,
  engine: 1,
  permissions: {
    network: ["https://maxbo718.github.io", "https://cdn.jsdelivr.net"],
  },
  extensions: [
    {
      // 打开即可看到 8 条，不用先搜索
      type: "list",
      id: "browse",
      title: "变体清单",
      style: "poster-grid",
      search: { id: "main" },
      tabs: async function () {
        return { tabs: [{ id: "all", title: "全部" }], default: "all" };
      },
      load: async function () {
        return { items: ITEMS.map(toItem) };
      },
    },
    {
      type: "search",
      id: "main",
      title: "搜索",
      search: async function (ctx, input) {
        return ITEMS.map(toItem);
      },
    },
    {
      type: "detail",
      id: "main",
      title: "详情",
      load: async function (ctx, input) {
        var it = find(input && input.ref && input.ref.key) || ITEMS[0];
        return {
          id: it.key,
          title: it.title,
          cover: "",
          description: it.url,
          episodes: [{ index: 1, title: "播放" }],
        };
      },
    },
    {
      type: "playback",
      id: "main",
      title: "播放",
      sources: async function (ctx, input) {
        var it = find(input && input.ref && input.ref.key) || ITEMS[0];
        return [{ url: it.url, quality: "原画" }];
      },
    },
  ],
});
