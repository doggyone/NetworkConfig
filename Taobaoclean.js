/**
 * TaobaoClean.js - 淘宝（Taobao iOS）预加载 / 广告 / AMDC 调度 Request 阶段精准拦截脚本
 *
 * 适用环境：Quantumult X 1.5.0+（已在 1.8.1 验证 script-request-header 直接返回 status 机制）
 * 仓库路径：https://raw.githubusercontent.com/doggyone/NetworkConfig/main/TaobaoClean.js
 * 配套配置：https://raw.githubusercontent.com/doggyone/NetworkConfig/main/TaobaoClean.conf
 * 配套分流：https://raw.githubusercontent.com/doggyone/NetworkConfig/main/TaobaoBlockGuide.list
 *
 * 设计原则（Request 阶段直接拦断，不让被拦截请求发往服务器）：
 * 1. 视频 CDN 白名单放行用户主动点开的商品主图视频（sbt=detailmain / b=shopcenter）
 * 2. 拦截后台静默视频预加载（preLoad=1 / ggpick_preload / guangguang 预加载分片）
 * 3. 拦截页面预取（et-prefetch.json 及通用 prefetch / preload 路径）
 * 4. 拦截阿里妈妈广告与埋点（tanx.com / fourier.taobao.com/rp / mmstat.com）
 * 5. 拦截 AMDC 域名与 IP 直连调度（/amdc/mobileDispatch），防止绕过 host 分流规则
 * 6. 兜底拦截降级到 HTTPS 的 guide-acs.m.taobao.com 首页导购流请求
 */

// ==================== 用户可调配置开关 ====================
const CONFIG = {
  // 拦截模式：
  //   "abort" -> 返回 404 Not Found + Connection: close，直接掐断请求
  //   "empty" -> 返回 200 OK 空载荷（JSON 返回 "{}"，JS 返回 ""，视频/其他返回 204），减少客户端重试
  MODE: "abort",

  // 调试日志开关（在 Quantumult X 日志中输出 [ALLOW] / [BLOCK] 命中明细）
  DEBUG: true,

  // 分项功能开关
  BLOCK_VIDEO_PRELOAD: true,  // 拦截逛逛/首页后台静默视频预加载，放行商品详情主图视频
  BLOCK_PREFETCH: true,       // 拦截 et-prefetch.json 等静默预取资源
  BLOCK_ADS_TRACKING: true,   // 拦截 tanx.com 广告、fourier 埋点、mmstat 统计
  BLOCK_AMDC: true,           // 拦截 AMDC 域名及 IP 直连（防止淘宝拿直连 IP 绕过 guide-acs 拦截）
  BLOCK_GUIDE_HTTP: true,     // 兜底拦截任何降级为 HTTPS 的 guide-acs.m.taobao.com 请求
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

function buildBlockResponse(targetUrl, kind) {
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

  // 默认 abort 模式：在 Request 阶段直接返回 404 断连，不发往服务器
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
  $done(buildBlockResponse(url, kind));
}

function main() {
  if (!url) {
    $done({});
    return;
  }

  const lowerUrl = url.toLowerCase();

  // 1. AMDC（HTTPDNS 域名及 IP 直连）拦截
  if (CONFIG.BLOCK_AMDC && /\/amdc\/mobiledispatch(?:\?|$)/i.test(url)) {
    return block("AMDC_DISPATCH", "json");
  }

  // 2. 首页导购网关兜底拦截（TCP 层由 TaobaoBlockGuide.list 拦断，此处兜底 HTTPS 降级请求）
  if (CONFIG.BLOCK_GUIDE_HTTP && /^https?:\/\/guide-acs(?:4miniapp-inner)?\.m\.taobao\.com\//i.test(url)) {
    return block("GUIDE_ACS_FEED", "json");
  }

  // 3. 视频 CDN：白名单放行商品详情主动播放，精准拦截后台静默预加载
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

    // 明确命中预加载特征 -> 直接拦截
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

    // 白名单放行用户主动点开的商品详情主图视频（如 sbt=detailmain / b=shopcenter）
    if (sbt === "detailmain" || bizGroup.indexOf("detailmain") !== -1 || bParam === "shopcenter") {
      return allow(`VIDEO_DETAIL_MAIN(sbt=${sbt})`);
    }

    // 其余未知视频请求默认放行，避免误伤正常视频播放
    return allow("VIDEO_OTHER");
  }

  // 4. 饿了么/淘宝页面静默预取（如 tb.ele.me/.../et-prefetch.json）
  if (CONFIG.BLOCK_PREFETCH && /(?:prefetch|preload)/i.test(lowerUrl)) {
    return block("PREFETCH_RESOURCE", "json");
  }

  // 5. 阿里妈妈广告与前端埋点（tanx.com / fourier.taobao.com/rp / mmstat.com）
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

  // 未命中任何拦截规则，原样放行
  allow("DEFAULT_PASS");
}

main();