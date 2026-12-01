/**
 * 小红书禁止自动刷新与后台静默预加载脚本 (Quantumult X)
 *
 * 功能说明：
 * 1. 拦截冷启动/自动刷新首页推文 (rec.xiaohongshu.com/api/sns/v6/homefeed)
 *    - 仅放行手动下拉刷新 (refresh_type=1) 与上滑翻页加载更多 (refresh_type=3)
 *    - 拦截冷启动自动刷新 (refresh_type=2 或 launch_scenario=1) 及其他静默预刷新
 * 2. 拦截后台静默预加载笔记详情 (edith.xiaohongshu.com/api/sns/v1/note/detailfeed/preload)
 * 3. 关闭冷启动/切回前台超时自动刷新开关 (edith.xiaohongshu.com/api/sns/v1/system/cold_start_config)
 *
 * 仓库路径建议：QuantumultX/Scripts/xhs_no_auto_refresh.js
 * 注意：需在 Quantumult X [general] 中配置 udp_drop_list = 443 以禁用 QUIC。
 */

// ==================== 可调开关 ====================
// 严格白名单模式：true = 仅放行 refresh_type=1(手动下拉) 和 refresh_type=3(上滑翻页)，拦截其余所有刷新类型
//                false = 仅拦截 refresh_type=2 或 launch_scenario=1
const STRICT_MANUAL_ONLY = true;

// 拦截响应方式：
// "abort" = 返回 499/403 中断请求（推荐：App 会保留上次首页画面不动，不会白屏）
// "empty" = 返回 HTTP 200 空数据（若 "abort" 导致频繁弹窗提示网络异常，可改为 "empty"）
const BLOCK_MODE = "abort";

// 是否输出调试日志到 Quantumult X 日志面板
const DEBUG = true;
// ==================================================

function log(msg) {
  if (DEBUG) {
    console.log(`[XHS-NoAutoRefresh] ${msg}`);
  }
}

function getQueryParam(url, key) {
  const regex = new RegExp(`[?&]${key}=([^&#]*)`, "i");
  const match = url.match(regex);
  return match ? decodeURIComponent(match[1]) : null;
}

function blockRequest(reason) {
  log(`🚫 已拦截请求 | 原因: ${reason}`);
  if (BLOCK_MODE === "empty") {
    $done({
      status: "HTTP/1.1 200 OK",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({ code: 0, success: true, msg: "blocked_by_qx", data: [] }),
    });
  } else {
    $done({
      status: "HTTP/1.1 403 Forbidden",
      headers: { "Content-Type": "text/plain; charset=utf-8" },
      body: "Blocked auto-refresh by Quantumult X",
    });
  }
}

const url = ($request && $request.url) || "";

// 分支 A：处理响应体（关闭 cold_start_config 的 need_refresh）
if (typeof $response !== "undefined" && $response && $response.body) {
  let body = $response.body;
  if (url.includes("/api/sns/v1/system/cold_start_config")) {
    try {
      const obj = JSON.parse(body);
      if (obj && obj.data && obj.data.landing_explore_config) {
        obj.data.landing_explore_config.need_refresh = false;
        body = JSON.stringify(obj);
        log("✅ 已将 cold_start_config.landing_explore_config.need_refresh 修改为 false");
      }
    } catch (e) {
      // JSON 解析失败时退回正则替换
      body = body.replace(/"need_refresh"\s*:\s*true/g, '"need_refresh":false');
      log(`⚠️ JSON解析异常，已使用正则关闭 need_refresh: ${e}`);
    }
  }
  $done({ body });
} else {
  // 分支 B：处理请求阶段拦截（不向小红书服务器发送请求）
  if (/\/api\/sns\/v\d+\/homefeed(\?|$)/i.test(url)) {
    const refreshType = getQueryParam(url, "refresh_type");
    const launchScenario = getQueryParam(url, "launch_scenario");

    if (launchScenario === "1") {
      blockRequest(`homefeed 冷启动自动刷新 (launch_scenario=1, refresh_type=${refreshType})`);
    } else if (STRICT_MANUAL_ONLY) {
      // 仅放行手动下拉 (1) 与上滑翻页 (3)
      if (refreshType === "1" || refreshType === "3") {
        log(`✅ 放行用户主动拉取 (refresh_type=${refreshType})`);
        $done({});
      } else {
        blockRequest(`homefeed 非主动刷新 (refresh_type=${refreshType})`);
      }
    } else {
      if (refreshType === "2") {
        blockRequest(`homefeed 自动刷新 (refresh_type=2)`);
      } else {
        log(`✅ 放行 homefeed (refresh_type=${refreshType})`);
        $done({});
      }
    }
  } else if (/\/api\/sns\/v\d+\/note\/detailfeed\/preload/i.test(url)) {
    blockRequest("后台静默预加载笔记详情 (detailfeed/preload)");
  } else {
    $done({});
  }
}