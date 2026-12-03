/**
 * TaobaoClean.js - 淘宝（Taobao iOS）通用精简脚本（视频预加载 / 页面预取 / 广告埋点）
 *
 * 适用环境：Quantumult X 1.5.2+（已在 1.8.1 验证）
 * 仓库路径：https://raw.githubusercontent.com/doggyone/NetworkConfig/main/TaobaoClean.js
 * 配套配置：https://raw.githubusercontent.com/doggyone/NetworkConfig/main/TaobaoClean.conf
 *
 * 定位（长期稳定、免维护、零 IP 依赖）：
 * 1. 视频 CDN 白名单放行用户主动点开的商品主图视频（sbt=detailmain / b=shopcenter）
 * 2. Request 阶段直接拦断后台静默视频预加载（preLoad=1 / ggpick_preload / guangguang）
 * 3. Request 阶段直接拦断页面静默预取（et-prefetch.json 等 prefetch/preload 资源）
 * 4. Request 阶段兜底拦断阿里妈妈广告与前端埋点（tanx.com / fourier.taobao.com/rp / mmstat.com）
 * 5. 不拦截 AMDC 与核心交易/导购通道，避免 App 反复重试耗电或误伤正常功能
 */

// ==================== 用户可调配置开关 ====================
const CONFIG = {
  // 拦截模式：
  //   "abort" -> 返回 404 Not Found + Connection: close，直接掐断请求
  //   "empty" -> 返回 200 OK 空载荷（JSON 返回 "{}"，JS 返回 ""，视频返回 204），减少重试
  MODE: "abort",

  // 调试日志开关（日常建议 false；排查命中情况时改为 true 并在 QX 日志搜索 [TaobaoClean]）
  DEBUG: false,

  // 分项功能开关
  BLOCK_VIDEO_PRELOAD: true,  // 拦截后台静默视频预加载，白名单放行商品详情主图视频
  BLOCK_PREFETCH: true,       // 拦截 et-prefetch.json 等静默预取资源
  BLOCK_ADS_TRACKING: true,   // 拦截 tanx.com 广告、fourier 埋点、mmstat 统计
};
// ========================================================

const url = ($request && $request.url) ? $request.url : "";

function log(tag, reason, targetUrl) {
  if (!CONFIG.DEBUG) return;
  const shortUrl = targetUrl.length > 140 ? targetUrl.slice(0, 140) + "..." : targetUrl;
  console.log(`[TaobaoClean] [${tag}] (${reason}) ${shortUrl}`);
}

function getQueryParam(rawUrl, key) {
  const qIndex = rawUrl.indexOf("?");
  if (qIndex === -1) return "";
  const query = rawUrl.slice(qIndex + 1);
  const pairs = query.split("&");
  const lowerKey = key.toLowerCase();
  for (let i = 0; i < pairs.length; i++) {
    const eq = pairs[i].indexOf("=");
    if (eq === -1) continue;
    const k = pairs[i].slice(0, eq).toLowerCase();
    if (k === lowerKey) {
      try {
        return decodeURIComponent(pairs[i].slice(eq + 1));
      } catch (e) {
        return pairs[i].slice(eq + 1);
      }
    }
  }
  return "";
}

function buildBlockResponse(kind) {
  if (CONFIG.MODE === "empty") {
    if (kind === "video") {
      return {
        status: "HTTP/1.1 204 No Content",
        headers: { "Connection": "close" },
        body: "",
      };
    }
    if (kind === "js") {
      return {
        status: "HTTP/1.1 200 OK",
        headers: {
          "Content-Type": "application/javascript; charset=utf-8",
          "Cache-Control": "no-store",
        },
        body: "",
      };
    }
    return {
      status: "HTTP/1.1 200 OK",
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
      },
      body: "{}",
    };
  }

  return {
    status: "HTTP/1.1 404 Not Found",
    headers: { "Connection": "close" },
    body: "",
  };
}

function allow(reason) {
  log("ALLOW", reason, url);
  $done({});
}

function block(reason, kind) {
  log(`BLOCK:${CONFIG.MODE}`, reason, url);
  $done(buildBlockResponse(kind));
}

function main() {
  if (!url) {
    $done({});
    return;
  }

  const lowerUrl = url.toLowerCase();

  // 1. 视频 CDN：白名单放行商品详情主动播放，精准拦截后台静默预加载
  if (/^https?:\/\/[^\/]*cloudvideocdn\.taobao\.com\//i.test(url)) {
    if (!CONFIG.BLOCK_VIDEO_PRELOAD) {
      return allow("VIDEO_PRELOAD_DISABLED");
    }

    const preLoad = getQueryParam(url, "preLoad");
    const bizCode = getQueryParam(url, "bizCode").toLowerCase();
    const sbt = getQueryParam(url, "sbt").toLowerCase();
    const bizGroup = getQueryParam(url, "bizGroup").toLowerCase();
    const bParam = getQueryParam(url, "b").toLowerCase();
    const pParam = getQueryParam(url, "p").toLowerCase();

    const isPreload =
      preLoad === "1" ||
      preLoad === "true" ||
      bizCode.indexOf("preload") !== -1 ||
      sbt.indexOf("preload") !== -1 ||
      bizGroup.indexOf("preload") !== -1 ||
      bParam === "guangguang" ||
      pParam.indexOf("guangguang_pick") !== -1;

    if (isPreload) {
      return block(`VIDEO_PRELOAD(sbt=${sbt || "-"},bizCode=${bizCode || "-"},preLoad=${preLoad || "-"})`, "video");
    }

    if (sbt === "detailmain" || bizGroup.indexOf("detailmain") !== -1 || bParam === "shopcenter") {
      return allow(`VIDEO_DETAIL_MAIN(sbt=${sbt})`);
    }

    return allow("VIDEO_OTHER");
  }

  // 2. 页面静默预取资源（tb.ele.me / g.alicdn.com 的 et-prefetch.json 等）
  if (CONFIG.BLOCK_PREFETCH && /(?:prefetch|preload)/i.test(lowerUrl)) {
    return block("PREFETCH_RESOURCE", "json");
  }

  // 3. 阿里妈妈广告与前端埋点
  if (CONFIG.BLOCK_ADS_TRACKING) {
    if (/^https?:\/\/(?:[\w-]+\.)?tanx\.com\//i.test(url)) {
      return block("TANX_AD", "json");
    }
    if (/^https?:\/\/fourier\.taobao\.com\/rp(?:\?|$)/i.test(url)) {
      return block("FOURIER_TRACKING", "js");
    }
    if (/^https?:\/\/(?:[\w-]+\.)?mmstat\.com\//i.test(url)) {
      return block("MMSTAT_TRACKING", "js");
    }
  }

  allow("DEFAULT_PASS");
}

main();