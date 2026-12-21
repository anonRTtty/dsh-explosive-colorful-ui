/**
 * dsh-explosive-colorful-ui — 客户端半边
 *
 * 把内置的「智能体团队协作」开关从**模型选择面板里的那一行**
 * （`conversation.input.model.options` / id `agent-team`，属
 * `@deepseek-ai/dsh-client-ui-agent-team`）搬到**输入框工具行**，
 * 做成一个紧凑的 pill 滑动开关，注册在 `conversation.input.right`
 * 且 `order: 30` —— 该槽位里识图按钮（`vision-router-mode-toggle`）与
 * 推理等级控件（`codex-effort-slider`）都是 `order: 40`，所以 order 30
 * 天然落在识图**左边**一步；而 InputBar 的 `standardControls` 先渲染
 * input.right 再渲染 input.model，于是它同时也在模型选择按钮左边两步。
 *
 * 内置那一行仍在 asar 里注册、无法从外部注销，因此这里用一段注入的 CSS
 * 把它隐藏掉：`[data-slot-item]:has([data-model-menu-pane="agent-team"])`。
 * 不用 `data-plugin`，它在运行时是压缩后的宿主模块 id，不是包名。
 *
 * 状态与写入全部走会话自己的投影和远端：
 *   - 读：`props.useProjection('agentTeam')` → `{ enabled }`，undefined 时不渲染
 *   - 写：`ctx.remote.agentTeams.setEnabled(sessionId, enabled)` → `{ ok, error? }`
 *   - 乐观更新：点击立刻翻转本地态，失败回滚并提示（`props.reportFailure`，
 *     缺失时降级为 title + console.error），成功等投影追平再交还控制权
 *
 * 三条纪律：
 *   1. 只碰自己的插槽条目和自己的样式，不改宿主的 DOM/class
 *   2. fail-open：任何一步找不到（投影缺失、坐标缺失、远端缺失）就什么都不做，
 *      绝不连累输入区
 *   3. 不注入消息、不持久化、不监听会话事件
 */
window.__ModuleLoader__.load({
  id: 'dsh-explosive-colorful-ui',
  factory: function (require) {
    var module = { exports: {} };
    var exports = module.exports;

    var React = require('react');

    var PACKAGE_ID = 'dsh-explosive-colorful-ui';
    var SLOT_NAME = 'conversation.input.right';
    var ENTRY_ID = 'agent-team-toggle';
    /** 识图 / 推理等级 = 40；30 落在它们左边。 */
    var ENTRY_ORDER = 30;
    var NS = 'agent-team-toggle';

    /* ── 字典（运行时注册进 Client locale 服务） ───────────────────────── */

    var ZH = {
      label: '智能体团队协作',
      on: '开',
      off: '关',
      enabled: '智能体团队协作已开启',
      disabled: '智能体团队协作已关闭',
      failed: '切换智能体团队协作失败：{message}',
      unavailable: '当前会话不能切换智能体团队协作'
    };

    var EN = {
      label: 'Agent team',
      on: 'On',
      off: 'Off',
      enabled: 'Agent team is on',
      disabled: 'Agent team is off',
      failed: 'Could not switch the agent team: {message}',
      unavailable: 'This session cannot switch the agent team'
    };

    function interpolate(text, vars) {
      if (!vars) return text;
      return String(text).replace(/\{(\w+)\}/g, function (match, name) {
        return Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : match;
      });
    }

    /* ── 开态配色与装饰动画（样式表与组件共用同一组常量） ───────────────
     * 渐变只有这一条：轨道填充、炸开的碎片、归位后的封口块都用它，
     * 拼回去时才不会有色差/接缝。
     *
     * 动画只有两条，**常驻**在装饰层上，开/关两态给出同一条声明 —— 状态翻转
     * 只切 opacity / visibility，浏览器不会把动画从 0% 重放。重放的那一帧
     * 就是用户看到的「闪」（流光跳回起点、呼吸光突然变暗）。
     */
    var PILL_GRADIENT = 'linear-gradient(90deg,#7c5cff 0%,#a855f7 55%,#c084fc 100%)';
    var TEXT_GRADIENT = 'linear-gradient(96deg,#8b5cf6 0%,#c084fc 42%,#a78bfa 68%,#8b5cf6 100%)';
    var SHIMMER_ANIMATION = 'dsh-att-shimmer 7s linear infinite';
    var BREATHE_ANIMATION = 'dsh-att-breathe 3.2s ease-in-out infinite';
    var SHIMMER_PERIOD_MS = 7000;
    var BREATHE_PERIOD_MS = 3200;

    /** `props.t` 缺席时的降级翻译（拿不到 locale 服务也不该让按钮说不出话）。 */
    function fallbackTranslate(key, vars) {
      var dict = ZH;
      try {
        var tag = (typeof document !== 'undefined' && document.documentElement && document.documentElement.lang)
          || (typeof navigator !== 'undefined' && navigator.language)
          || 'zh';
        dict = /^zh/i.test(String(tag)) ? ZH : EN;
      } catch (error) {
        dict = ZH;
      }
      var value = Object.prototype.hasOwnProperty.call(dict, key) ? dict[key] : key;
      return interpolate(value, vars);
    }

    /* ── 样式（全部自包含，class 前缀 dsh-att-） ───────────────────────── */

    var CSS = [
      '.dsh-att{position:relative;display:inline-flex;align-items:center;gap:6px;flex:0 1 auto;min-width:0;line-height:0}',

      /* 文本标签：两层常驻叠放 —— 底层灰字（关态）、上层渐变流光字（开态）。
         状态翻转只切 opacity：既没有「颜色透明 → 灰字淡入」的空档，也不会
         因为 data-state 翻转把 shimmer 从 0% 重放（重放那一帧就是闪）。
         字重/字号压到 12px，避免把工具行撑高。 */
      '.dsh-att__label{position:relative;display:inline-block;font-size:12px;font-weight:500;line-height:1;'
        + 'letter-spacing:.01em;white-space:nowrap;color:var(--dsw-alias-label-secondary,#61666b);'
        + 'cursor:pointer;user-select:none;max-width:11em;overflow:hidden;vertical-align:middle}',

      '.dsh-att__label-plain{display:inline-block;max-width:100%;overflow:hidden;text-overflow:ellipsis;'
        + 'white-space:nowrap;vertical-align:top;transition:color .22s ease,opacity .22s ease}',

      '.dsh-att__label:hover .dsh-att__label-plain{color:var(--dsw-alias-label-primary,#0f1115)}',

      /* 渐变字：background-clip 裁到字上；animation 常驻基类（不随状态增删） */
      '.dsh-att__label-grad{position:absolute;left:0;top:0;right:0;display:block;max-width:100%;overflow:hidden;'
        + 'text-overflow:ellipsis;white-space:nowrap;vertical-align:top;color:transparent;'
        + 'background-image:' + TEXT_GRADIENT + ';background-size:220% 100%;background-position:0% 50%;'
        + '-webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent;'
        + 'opacity:0;transition:opacity .22s ease;pointer-events:none;animation:' + SHIMMER_ANIMATION + '}',

      '.dsh-att[data-state="on"] .dsh-att__label-plain{opacity:0}',
      '.dsh-att[data-state="on"] .dsh-att__label-grad{opacity:1}',

      '.dsh-att[data-locked="true"] .dsh-att__label{opacity:.45;cursor:not-allowed}',

      /* 按钮本体：透明承载，开关画在 track 上，便于 hover 只抬一层 */
      '.dsh-att__switch{position:relative;display:inline-flex;align-items:center;margin:0;padding:2px;border:0;background:transparent;'
        + 'border-radius:999px;cursor:pointer;line-height:0;color:inherit;font:inherit;'
        + 'transition:transform .16s ease,opacity .16s ease;-webkit-tap-highlight-color:transparent}',

      '.dsh-att__switch:hover:not(:disabled){transform:translateY(-1px)}',
      '.dsh-att__switch:active:not(:disabled){transform:translateY(0)}',
      '.dsh-att__switch:disabled{cursor:not-allowed;opacity:.42}',
      '.dsh-att__switch:focus-visible{outline:2px solid var(--dsw-alias-brand-primary,#5b7cff);outline-offset:2px}',

      /* 轨道：关 = 灰底；开 = 品牌渐变铺在独立的填充层上，用 opacity 过渡。
         background 在「颜色 ↔ 渐变」之间不可插值，硬拿它做过渡会让浏览器在
         过渡中途离散跳一下 —— 那一跳就是用户看到的「按钮闪一下」。 */
      '.dsh-att__track{position:relative;display:block;width:32px;height:18px;border-radius:999px;'
        + 'background:var(--dsw-alias-bg-layer-2,#e7e8ee);'
        + 'box-shadow:inset 0 0 0 1px var(--dsw-alias-border-l2,rgba(0,0,0,.14));'
        + 'transition:box-shadow .22s ease}',

      '.dsh-att__onfill{position:absolute;inset:0;border-radius:inherit;pointer-events:none;'
        + 'background:' + PILL_GRADIENT + ';opacity:0;transition:opacity .22s ease}',

      '.dsh-att__switch[data-state="on"] .dsh-att__onfill{opacity:1}',

      '.dsh-att__switch[data-state="on"] .dsh-att__track{'
        + 'box-shadow:inset 0 0 0 1px rgba(255,255,255,.18),0 0 9px rgba(139,92,246,.42),0 0 16px rgba(168,85,247,.16)}',

      '.dsh-att__switch[data-state="on"]:hover:not(:disabled) .dsh-att__track{'
        + 'box-shadow:inset 0 0 0 1px rgba(255,255,255,.26),0 0 12px rgba(139,92,246,.55),0 0 24px rgba(168,85,247,.26)}',

      /* 开启态的呼吸微光：克制，只在一层薄光上做 0.06 ↔ 0.24 的透明度。
         动画常驻、关态只是 visibility:hidden —— 状态翻转不重启、不闪。 */
      '.dsh-att__glow{position:absolute;inset:-3px;border-radius:999px;pointer-events:none;visibility:hidden;'
        + 'background:radial-gradient(closest-side,rgba(168,85,247,.58),rgba(168,85,247,0) 72%);'
        + 'animation:' + BREATHE_ANIMATION + '}',

      '.dsh-att__switch[data-state="on"] .dsh-att__glow{visibility:visible}',

      /* 长按蓄力时的位移由内联 transform 驱动（rAF 每帧写），这里只给个提示位 */
      '.dsh-att__switch[data-charge="true"]{will-change:transform}',

      /* 炸开的覆盖层与残片：只做兜底样式，尺寸/位置由内联 style 精确给出 */
      '.dsh-att__boom{position:fixed;inset:0;pointer-events:none;overflow:hidden}',
      '.dsh-att__shard{position:absolute;will-change:transform;pointer-events:none;border:0}',

      /* 封口块：归位那一下顶替全部碎片 —— 实心胶囊、和按钮 rect 等大、
         无边框、无内阴影、碎片之间没有缝隙，视觉上就是一个完整的按钮 */
      '.dsh-att__seal{position:absolute;margin:0;padding:0;border:0;box-sizing:border-box;pointer-events:none;'
        + 'border-radius:999px;background:' + PILL_GRADIENT + ';box-shadow:none;will-change:opacity}',

      /* 旋钮：圆点 + 极淡的投影；开启时右移 14px（32 - 14 - 2*2） */
      '.dsh-att__knob{position:absolute;top:2px;left:2px;width:14px;height:14px;border-radius:50%;background:#fff;'
        + 'box-shadow:0 1px 2px rgba(0,0,0,.30),0 0 0 .5px rgba(0,0,0,.06);'
        + 'transition:transform .22s cubic-bezier(.32,.88,.35,1)}',

      '.dsh-att__switch[data-state="on"] .dsh-att__knob{transform:translateX(14px)}',
      '.dsh-att__switch[data-state="on"] .dsh-att__knob{'
        + 'box-shadow:0 1px 2px rgba(76,29,149,.42),0 0 6px rgba(168,85,247,.5),0 0 0 .5px rgba(0,0,0,.05)}',

      /* 失败环：只染一圈，不改变形状 */
      '.dsh-att__switch[data-error="true"] .dsh-att__track{'
        + 'box-shadow:inset 0 0 0 1px var(--dsw-alias-state-error-primary,#e5484d),0 0 6px rgba(229,72,77,.32)}',

      '@keyframes dsh-att-breathe{0%,100%{opacity:.06}50%{opacity:.24}}',
      '@keyframes dsh-att-shimmer{0%{background-position:0% 50%}100%{background-position:220% 50%}}',

      /* 屏幕阅读器专用：失败原因的可读副本 */
      '.dsh-att__sr{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;'
        + 'clip:rect(0 0 0 0);clip-path:inset(50%);white-space:nowrap;border:0}',

      '@media (prefers-reduced-motion:reduce){[data-ns-idle="true"]::after{animation:none!important;opacity:0!important}}',
      '@media (prefers-reduced-motion:reduce){'
        + '.dsh-att__switch,.dsh-att__track,.dsh-att__knob,.dsh-att__label-plain,.dsh-att__label-grad,'
        + '.dsh-att__onfill{transition:none!important}'
        + '.dsh-att__glow,.dsh-att__label-grad{animation:none!important}'
        + '.dsh-att__glow{opacity:0!important}}',

      /* ── 隐藏内置那行 ──────────────────────────────────────────────────
       * 模型选择面板里的「智能体团队协作 · 开/关 ›」是一个 list 条目，外层
       * 包装是 <div data-slot-item data-plugin="…">，但 data-plugin 取的是
       * entry.module —— 运行时是宿主 bundle 的压缩模块 id（不叫包名），
       * 所以不按它匹配。改为按内置按钮自带的 data-model-menu-pane="agent-team"
       * （TeamModeToggle.tsx 第 47 行）向上选中包装层。
       * 只命中 list 条目：设置面/链式槽没有 [data-slot-item]，不会被误伤。
       */
      '[data-slot-item]:has([data-model-menu-pane="agent-team"]){display:none!important}'
    ].join('\n');

    function installStyles(ctx) {
      ctx.effect(function () {
        if (typeof document === 'undefined' || !document.head) return undefined;
        var tag = document.createElement('style');
        tag.setAttribute('data-dsh-plugin', PACKAGE_ID);
        tag.setAttribute('data-dsh-plugin-css', 'agent-team-toggle');
        /* 发送按钮的样式一起塞进同一张表：宿主只允许一个 <style> 节点更好管 */
        tag.textContent = CSS + '\n' + SEND_FX_CSS + '\n' + SEND_DANGER_CSS + '\n' + NEW_SESSION_FX_CSS;
        document.head.appendChild(tag);
        return function () {
          if (tag.parentNode) tag.parentNode.removeChild(tag);
        };
      }, 'agent-team-toggle: styles');
    }

    /* ── 长按炸开：常量 + 纯函数（全部可离线测试） ───────────────────── */

    /** 蓄满力所需时间；到点炸开。 */
    var LONG_PRESS_MS = 850;
    /** 短按的判定上限：低于它就是一次普通点击（松手即 toggle）。 */
    var CLICK_MAX_MS = 180;
    /** 蓄力抖动：位移幅度（px）、旋转幅度（deg）与缩放上限（要看得见）。 */
    var MAX_SHAKE_PX = 24;
    var MAX_SHAKE_DEG = 3.6;
    var MAX_CHARGE_SCALE = 1.30;
    /** 飞散时长 / 归位时长 / 重力 / 弹性。
        节奏 ≈ FLY_MS + MERGE_MS + ASSEMBLE_HOLD_MS ≈ 1.78s（按反馈定在 ~1.8s）。 */
    var FLY_MS = 1420;
    var MERGE_MS = 180;
    var GRAVITY = 900;
    var RESTITUTION = 0.55;
    /** 覆盖层 z-index：盖过对话浮层，但仍低于宿主自己的 modal 层。 */
    var OVERLAY_Z = 2147483000;
    /** 胶囊切片：5 列 × 2 行 = 10 片。 */
    var SLICE_COLS = 5;
    var SLICE_ROWS = 2;
    /**
     * 相邻切片的窗口互相外扩的总量（px，每边各外扩一半）。
     * 两个窗口在交界处叠 1px、且每片背景都是同一条铺满整颗胶囊的渐变，
     * 所以重叠区颜色完全一致 —— 叠出来的是一条同色带，不是发丝缝。
     */
    var SLICE_OVERLAP = 1;
    /** 发送按钮「拼好」之后停一拍，再把按钮交还宿主（ms）。 */
    var ASSEMBLE_HOLD_MS = 120;
    /**
     * 蓄力多久才开始抖：短于一瞬的点击不碰 transform/will-change，
     * 避免普通点击时药丸建/拆合成层（那一下的观感也是“闪”）。
     */
    var CHARGE_DELAY_MS = 160;
    /** 封口块：归位完成后顶替全部碎片的整块胶囊（圆角按胶囊给满）。 */
    var SEAL_RADIUS = 999;
    /** 封口块淡出时长（ms）：真按钮在它底下同时出现，衔接不跳。 */
    var SEAL_FADE_MS = 150;

    function prefersReducedMotion() {
      try {
        if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
        return window.matchMedia('(prefers-reduced-motion: reduce)').matches === true;
      } catch (error) {
        return false;
      }
    }

    /** 蓄力进度 0→1（线性）。 */
    function chargeAmount(elapsedMs) {
      var elapsed = Number(elapsedMs);
      if (!isFinite(elapsed) || elapsed <= 0) return 0;
      if (elapsed >= LONG_PRESS_MS) return 1;
      return elapsed / LONG_PRESS_MS;
    }

    /**
     * 蓄力缩放：1 → MAX_CHARGE_SCALE，缓入（充电手感）。
     * 到 850ms 恰好是 MAX_CHARGE_SCALE，炸开时的残片尺寸拿它当基准，不会跳。
     */
    function chargeScale(amount) {
      var value = Math.max(0, Math.min(1, Number(amount) || 0));
      return 1 + (MAX_CHARGE_SCALE - 1) * value * value;
    }

    /**
     * 抖动量：x / y / rot 各自独立相位，幅度随蓄力升到 MAX_SHAKE_PX / MAX_SHAKE_DEG。
     * 返回 [x, y, rot]（两位小数）。
     */
    function shakeOffset(amount, random, timeMs, speed) {
      var roll = typeof random === 'function' ? random : null;
      var value = Math.max(0, Math.min(1, Number(amount) || 0));
      /* 幅度包络：先冲到 80%，后半段再慢慢补满 —— 蓄力的"劲"更清楚 */
      var envelope = value < 0.6 ? (value / 0.6) * 0.8 : 0.8 + ((value - 0.6) / 0.4) * 0.2;
      var span = MAX_SHAKE_PX * envelope;
      var turn = MAX_SHAKE_DEG * envelope;
      var t = typeof timeMs === 'number' && isFinite(timeMs)
        ? timeMs
        : (typeof performance !== 'undefined' && performance && typeof performance.now === 'function' ? performance.now() : Date.now());
      var rate = typeof speed === 'number' && isFinite(speed) && speed > 0 ? speed : 1;
      var phase = (t / 1000) * rate;
      /* 三个不同频率叠加：看起来是「抖」，而不是每帧重抽一次的「闪」 */
      var x = (Math.sin(phase * 41.7) * 0.55 + Math.sin(phase * 23.1 + 1.7) * 0.30 + Math.sin(phase * 67.3 + 0.4) * 0.15) * span;
      var y = (Math.sin(phase * 37.3 + 2.1) * 0.55 + Math.sin(phase * 19.7 + 0.9) * 0.30 + Math.sin(phase * 61.1 + 2.6) * 0.15) * span;
      var rot = (Math.sin(phase * 29.7 + 1.1) * 0.6 + Math.sin(phase * 53.9 + 2.2) * 0.4) * turn;
      if (roll) {
        /* 兼容旧签名（测试用固定随机流）：把随机值当相位偏置，同一输入仍然同输出 */
        x = Math.sin(phase * 41.7 + roll() * 6.283) * span;
        y = Math.sin(phase * 37.3 + roll() * 6.283) * span;
        rot = Math.sin(phase * 29.7 + roll() * 6.283) * turn;
      }
      return [
        Math.round(x * 100) / 100 || 0,
        Math.round(y * 100) / 100 || 0,
        Math.round(rot * 100) / 100 || 0
      ];
    }

    /** 归位进度：0→1 线性钳制（MERGE_MS 内全部同时到达）。 */
    function mergeAmount(elapsedMs) {
      var elapsed = Number(elapsedMs);
      if (!isFinite(elapsed) || elapsed <= 0) return 0;
      if (elapsed >= MERGE_MS) return 1;
      return elapsed / MERGE_MS;
    }

    /**
     * 封口块几何（纯函数）：严格等于按钮 rect，圆角按胶囊给满 999px。
     *
     * 为什么要封口块：10 片碎片各自带圆角、边缘光，飞回原位后边和边之间
     * 必然有发丝缝；而且碎片是各自独立合成的，任何亚像素偏差都会露缝。
     * 所以「到达原位」的那一帧干脆把所有碎片撤掉，换成一整块和按钮等大的
     * 实心胶囊 —— 拼好的样子就是一个完整的按钮，不是十块拼图。
     */
    function sealRect(rect) {
      var box = rect || {};
      return {
        left: Number(box.left) || 0,
        top: Number(box.top) || 0,
        width: Math.max(0, Number(box.width) || 0),
        height: Math.max(0, Number(box.height) || 0),
        borderRadius: SEAL_RADIUS
      };
    }

    /** 归位是否已经完成：只有完成的那一帧才允许换成封口块。 */
    function mergeEnds(amount) {
      var value = Number(amount);
      return isFinite(value) && value >= 1;
    }

    /**
     * 归位时间线（纯函数）：
     *   approach → 碎片还在飞回原位（shards = 碎片数，seal = null）；
     *   seal     → 已经到达：碎片全部撤掉（shards = 0），换成封口块。
     * 拆成纯函数是为了能离线断言「归位结束时不能再有碎片」。
     */
    function mergeFrame(amount, rect, shardCount) {
      var count = Math.max(0, Math.floor(Number(shardCount) || 0));
      if (!mergeEnds(amount)) return { phase: 'approach', shards: count, seal: null };
      return { phase: 'seal', shards: 0, seal: sealRect(rect) };
    }

    /**
     * 封口块节点：位置/尺寸严格等于按钮 rect，radius 999px、实心同款渐变、
     * 无边框、无阴影 —— 它看起来就是按钮本身（不是十块拼图）。
     * 传 doc 是为了离线测试能塞假 document；没有 doc 就返回 null。
     */
    function createSealNode(doc, rect) {
      var sealBox = sealRect(rect);
      if (!doc || typeof doc.createElement !== 'function') return null;
      var node = doc.createElement('div');
      node.className = 'dsh-att__seal';
      if (node.setAttribute) node.setAttribute('aria-hidden', 'true');
      if (node.style) {
        node.style.position = 'absolute';
        node.style.left = sealBox.left + 'px';
        node.style.top = sealBox.top + 'px';
        node.style.width = sealBox.width + 'px';
        node.style.height = sealBox.height + 'px';
        node.style.borderRadius = sealBox.borderRadius + 'px';
        node.style.background = PILL_GRADIENT;
        node.style.border = '0';
        node.style.padding = '0';
        node.style.margin = '0';
        node.style.boxShadow = 'none';
        node.style.pointerEvents = 'none';
      }
      return node;
    }

    /**
     * 这一次按下能不能开始蓄力（纯函数）：开态、关态都必须允许。
     * 炸开是装饰，与开关状态无关；只拦禁用、写入中、已经在炸/已经在蓄力。
     */
    function canStartCharge(options) {
      var opts = options || {};
      return opts.disabled !== true
        && opts.pending !== true
        && opts.booming !== true
        && opts.charging !== true;
    }

    /**
     * 长按动画的总门（纯函数）：只有「开关处于开态」才允许蓄力/抖动/炸开。
     * 关态按住仍然记录一次 press —— 松手时按普通点击处理，照常开启。
     */
    function shouldChargeSwitch(options) {
      var opts = options || {};
      return opts.enabled === true && canStartCharge(opts);
    }

    /**
     * 事件目标是否落在药丸（开关按钮）里面。
     *
     * 长按炸开只认药丸本体：按在左边的文字上不蓄力（用户反馈「按住文字也能触发」），
     * 文字的短按照常切换开关。药丸内部的 track / knob 也算（它们是药丸的子节点）。
     */
    function insidePill(target, pill) {
      if (!target || !pill) return false;
      var node = target;
      for (var i = 0; i < 8 && node; i += 1) {
        if (node === pill) return true;
        node = node.parentNode || null;
      }
      return false;
    }

    /**
     * 状态翻转时装饰层怎么变（纯函数）：只返回透明度 / 可见性。
     * 动画声明两态完全相同 —— 所以翻转不会让 shimmer / breathe 从 0% 重放。
     */
    function decorationFrame(enabled) {
      var on = enabled === true;
      return {
        animated: SHIMMER_ANIMATION,
        breathe: BREATHE_ANIMATION,
        labelPlainOpacity: on ? 0 : 1,
        labelGradientOpacity: on ? 1 : 0,
        trackFillOpacity: on ? 1 : 0,
        glowVisible: on,
        transition: 'opacity .22s ease'
      };
    }

    /**
     * 负的 animation-delay（纯函数）：让重挂载后的装饰动画接着原来的相位跑，
     * 而不是从 0% 重来（重来那一下也是「闪」）。
     */
    function animationPhaseDelay(elapsedMs, periodMs) {
      var period = Number(periodMs) > 0 ? Number(periodMs) : 1;
      var elapsed = Number(elapsedMs);
      if (!isFinite(elapsed) || elapsed < 0) elapsed = 0;
      var phase = Math.round(elapsed % period);
      return phase === 0 ? '0ms' : '-' + phase + 'ms';
    }

    /**
     * 松手时该干什么：'toggle'（短按）/ 'cancel'（蓄力中松手）/ 'explode'（已满力）。
     * 开了 reduced-motion 时不播整套动画：长按直接取消，短按照常。
     */
    function pressDecision(durationMs, options) {
      var opts = options || {};
      var elapsed = Number(durationMs);
      if (!isFinite(elapsed) || elapsed < 0) elapsed = 0;
      if (opts.reducedMotion === true) {
        if (elapsed >= LONG_PRESS_MS) return 'cancel';
        return elapsed < CLICK_MAX_MS ? 'toggle' : 'cancel';
      }
      if (elapsed >= LONG_PRESS_MS) return 'explode';
      if (elapsed < CLICK_MAX_MS) return 'toggle';
      return 'cancel';
    }

    /** 把胶囊 rect 切成 cols×rows 片，每片带自己的绝对位置与尺寸。 */
    function slicePill(rect, cols, rows) {
      var columns = Math.max(1, Math.floor(Number(cols) || 1));
      var lines = Math.max(1, Math.floor(Number(rows) || 1));
      var box = rect || {};
      var left = Number(box.left) || 0;
      var top = Number(box.top) || 0;
      var width = Math.max(0, Number(box.width) || 0);
      var height = Math.max(0, Number(box.height) || 0);
      var cellWidth = width / columns;
      var cellHeight = height / lines;
      var slices = [];
      for (var row = 0; row < lines; row += 1) {
        for (var col = 0; col < columns; col += 1) {
          slices.push({
            index: slices.length,
            col: col,
            row: row,
            homeX: left + col * cellWidth,
            homeY: top + row * cellHeight,
            x: left + col * cellWidth,
            y: top + row * cellHeight,
            w: cellWidth,
            h: cellHeight
          });
        }
      }
      return slices;
    }

    function round2(value) {
      var number = Number(value);
      if (!isFinite(number)) number = 0;
      return Math.round(number * 100) / 100;
    }

    /**
     * 开关专用切片：「一颗胶囊被切开的窗口」。
     *
     * 和 `slicePill` 的独立矩形碎片不同：这里的每片窗口都只是**同一颗胶囊**
     * 上的一块可见区域。渲染时每片元素和按钮一样大、定位在按钮 rect 上、
     * 圆角给满 999px、背景铺同一条 PILL_GRADIENT，再用
     * `clip-path: inset(...)` 只露出自己那一格 —— 于是：
     *   · 每片天然带着胶囊的弧形外缘（左/右列、上/下行），不是方块；
     *   · 10 片的并集严格等于那颗胶囊，拼回去不会变成一坨；
     *   · 每片的渐变都在同一个坐标系里，重叠区颜色完全一致。
     *
     * 相邻两格各向外多露 `overlap / 2`（默认各 0.5px，共 1px）：
     * 发丝缝被这条同色叠带吃掉。窗口不会超出胶囊边界。
     *
     * 返回（`bx/by/bw/bh` 是窗口在按钮 rect 内的偏移与宽高）：
     *   homeX/homeY/w/h —— 窗口在视口里的位置与尺寸（归位目标就是它）
     *   clip            —— 可直接塞进 style.clipPath 的 inset 字符串
     */
    function slicePillWindows(rect, cols, rows, options) {
      var opts = options || {};
      var overlap = Number(opts.overlap);
      if (!isFinite(overlap) || overlap < 0) overlap = SLICE_OVERLAP;
      var grow = overlap / 2;
      var columns = Math.max(1, Math.floor(Number(cols) || 1));
      var lines = Math.max(1, Math.floor(Number(rows) || 1));
      var box = rect || {};
      var left = Number(box.left) || 0;
      var top = Number(box.top) || 0;
      var width = Math.max(0, Number(box.width) || 0);
      var height = Math.max(0, Number(box.height) || 0);
      var cellWidth = width / columns;
      var cellHeight = height / lines;
      var slices = [];
      for (var row = 0; row < lines; row += 1) {
        for (var col = 0; col < columns; col += 1) {
          /* 交界处两边各外扩 grow；贴着胶囊边缘那一侧不外扩（不能露出胶囊外） */
          var x0 = col === 0 ? 0 : col * cellWidth - grow;
          var x1 = col === columns - 1 ? width : (col + 1) * cellWidth + grow;
          var y0 = row === 0 ? 0 : row * cellHeight - grow;
          var y1 = row === lines - 1 ? height : (row + 1) * cellHeight + grow;
          var bx = round2(Math.max(0, Math.min(width, x0)));
          var by = round2(Math.max(0, Math.min(height, y0)));
          var bw = round2(Math.max(0, Math.min(width, x1) - bx));
          var bh = round2(Math.max(0, Math.min(height, y1) - by));
          slices.push({
            index: slices.length,
            col: col,
            row: row,
            bx: bx,
            by: by,
            bw: bw,
            bh: bh,
            homeX: round2(left + bx),
            homeY: round2(top + by),
            w: bw,
            h: bh,
            clip: 'inset(' + by + 'px '
              + round2(width - (bx + bw)) + 'px '
              + round2(height - (by + bh)) + 'px '
              + bx + 'px)'
          });
        }
      }
      return slices;
    }

    /**
     * 碎片元素的「外壳」内联样式（纯函数）：和按钮一样大、定位在按钮左上角，
     * 圆角给满胶囊、背景同一条渐变、clip-path 只露出自己那一格。
     * transform-origin 落在**自己窗口的中心** —— 自转/缩放都绕着这一片转，
     * 而不是绕着整颗按钮转（否则边缘那片会绕着远端甩出去）。
     */
    function shardWindowStyle(rect, slice) {
      var box = rect || {};
      var piece = slice || {};
      var bx = Number(piece.bx) || 0;
      var by = Number(piece.by) || 0;
      var bw = Math.max(0, Number(piece.bw) || 0);
      var bh = Math.max(0, Number(piece.bh) || 0);
      return {
        position: 'absolute',
        left: (Number(box.left) || 0) + 'px',
        top: (Number(box.top) || 0) + 'px',
        width: Math.max(0, Number(box.width) || 0) + 'px',
        height: Math.max(0, Number(box.height) || 0) + 'px',
        borderRadius: SEAL_RADIUS + 'px',
        background: PILL_GRADIENT,
        clipPath: piece.clip || 'inset(0px)',
        transformOrigin: round2(bx + bw / 2) + 'px ' + round2(by + bh / 2) + 'px'
      };
    }

    /**
     * 残片相对自己原位（home）的偏移（纯函数）。
     * x / y 是窗口中心；homeX / homeY + w / h 就是窗口原地。
     * 归位完成时这里必须是全 0 —— 即每片都「各归各位」，不是挤成一坨。
     */
    function shardOffset(shard) {
      var piece = shard || {};
      var w = Math.max(0, Number(piece.w) || 0);
      var h = Math.max(0, Number(piece.h) || 0);
      var homeCenterX = (Number(piece.homeX) || 0) + w / 2;
      var homeCenterY = (Number(piece.homeY) || 0) + h / 2;
      var scale = piece.scale === undefined ? 1 : Number(piece.scale);
      if (!isFinite(scale) || scale <= 0) scale = 1;
      return {
        dx: round2((Number(piece.x) || 0) - homeCenterX),
        dy: round2((Number(piece.y) || 0) - homeCenterY),
        rot: Math.round(Number(piece.rot) || 0),
        scale: Math.round(scale * 1000) / 1000
      };
    }

    /** 偏移 → transform 字符串（纯函数）。全 0 就是 `translate3d(0px,0px,0) rotate(0deg) scale(1)`。 */
    function shardTransform(offset) {
      var value = offset || {};
      var dx = Number(value.dx);
      var dy = Number(value.dy);
      var rot = Number(value.rot);
      var scale = Number(value.scale);
      if (!isFinite(dx)) dx = 0;
      if (!isFinite(dy)) dy = 0;
      if (!isFinite(rot)) rot = 0;
      if (!isFinite(scale) || scale <= 0) scale = 1;
      return 'translate3d(' + dx + 'px,' + dy + 'px,0)'
        + ' rotate(' + rot + 'deg)'
        + ' scale(' + scale + ')';
    }

    /**
     * 一片残片的物理步进：重力 + 四壁反弹（restitution）+ 位置钳制 + 落地摩擦。
     * 纯函数：不碰 DOM、不改入参，返回下一帧状态。
     */
    function stepShard(shard, dt, bounds, options) {
      var opts = options || {};
      var gravity = opts.gravity === undefined ? GRAVITY : Number(opts.gravity);
      var restitution = opts.restitution === undefined ? RESTITUTION : Number(opts.restitution);
      var floorFriction = opts.floorFriction === undefined ? 0.985 : Number(opts.floorFriction);
      var step = Number(dt);
      if (!isFinite(step) || step < 0) step = 0;
      if (step > 0.05) step = 0.05; /* 掉帧时不穿模 */

      var width = Math.max(0, Number(bounds && bounds.width) || 0);
      var height = Math.max(0, Number(bounds && bounds.height) || 0);
      var size = { w: Math.max(0, Number(shard.w) || 0), h: Math.max(0, Number(shard.h) || 0) };
      var maxX = Math.max(0, width - size.w);
      var maxY = Math.max(0, height - size.h);

      var next = {
        x: (Number(shard.x) || 0) + (Number(shard.vx) || 0) * step,
        y: (Number(shard.y) || 0) + (Number(shard.vy) || 0) * step,
        vx: Number(shard.vx) || 0,
        vy: (Number(shard.vy) || 0) + gravity * step,
        rot: (Number(shard.rot) || 0) + (Number(shard.spin) || 0) * step
      };

      if (next.x < 0) {
        next.x = 0;
        next.vx = Math.abs(next.vx) * restitution;
      } else if (next.x > maxX) {
        next.x = maxX;
        next.vx = -Math.abs(next.vx) * restitution;
      }

      if (next.y < 0) {
        next.y = 0;
        next.vy = Math.abs(next.vy) * restitution;
      } else if (next.y > maxY) {
        next.y = maxY;
        next.vy = -Math.abs(next.vy) * restitution;
        next.vx *= floorFriction;
      }

      return next;
    }

    function requestFrame(callback) {
      try {
        if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
          return window.requestAnimationFrame(callback);
        }
      } catch (error) { /* 落到 setTimeout */ }
      return setTimeout(callback, 16);
    }

    function cancelFrame(id) {
      try {
        if (typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function') {
          window.cancelAnimationFrame(id);
          return;
        }
      } catch (error) { /* 落到 clearTimeout */ }
      clearTimeout(id);
    }

    /** 统一时钟：优先 performance.now（rAF 与它同源），拿不到退回 Date.now。 */
    function clockNow() {
      try {
        if (typeof performance !== 'undefined' && performance && typeof performance.now === 'function') {
          return performance.now();
        }
      } catch (error) { /* 落到 Date.now */ }
      return Date.now();
    }

    /** 装饰动画的公共相位起点：组件重挂载时按它算负 delay，流光不从头重放。 */
    var DECOR_EPOCH = clockNow();

    /**
     * 「每个会话只自动开一次」的账本：内存 + sessionStorage 双保险，
     * 刷新页面也不会把用户手动关掉的又顶回来。
     */
    var autoEnabled = (function () {
      var memory = {};
      var PREFIX = 'dsh-att-auto:';
      function storage() {
        try {
          if (typeof window === 'undefined' || !window.sessionStorage) return null;
          return window.sessionStorage;
        } catch (error) {
          return null;
        }
      }
      return {
        has: function (sessionId) {
          var key = String(sessionId || '');
          if (!key) return true; /* 没有会话 id 就别自作主张 */
          if (memory[key] === true) return true;
          var store = storage();
          try {
            if (store && store.getItem(PREFIX + key) === '1') {
              memory[key] = true;
              return true;
            }
          } catch (error) { /* 隐私模式等，忽略 */ }
          return false;
        },
        mark: function (sessionId) {
          var key = String(sessionId || '');
          if (!key) return;
          memory[key] = true;
          var store = storage();
          try {
            if (store) store.setItem(PREFIX + key, '1');
          } catch (error) { /* 忽略 */ }
        },
        forget: function (sessionId) {
          var key = String(sessionId || '');
          delete memory[key];
          var store = storage();
          try {
            if (store) store.removeItem(PREFIX + key);
          } catch (error) { /* 忽略 */ }
        },
        clear: function () {
          memory = {};
        }
      };
    })();

    /* ── 组件 ────────────────────────────────────────────────────────── */

    /**
     * 子 agent 会话里团队协作没有意义（内置那一行也是这么藏的）。
     * @param props 插槽标准 props + 注入的 selectAgentTeam
     */
    function AgentTeamToggle(props) {
      var addressedChild = typeof props.useSession === 'function'
        ? props.useSession(function (snapshot) { return snapshot.subagent !== null; })
        : false;
      var listedChild = typeof props.useSessions === 'function'
        ? props.useSessions(function (state) {
          var row = state && state.byId ? state.byId[props.sessionId] : undefined;
          return Boolean(row && row.origin === 'subagent');
        })
        : false;
      if (addressedChild || listedChild) return null;
      return React.createElement(AgentTeamSwitch, props);
    }

    function AgentTeamSwitch(props) {
      var t = typeof props.t === 'function' ? props.t : fallbackTranslate;
      var mode = typeof props.useProjection === 'function' ? props.useProjection('agentTeam') : undefined;

      var optimisticSeat = React.useState(null);
      var optimistic = optimisticSeat[0];
      var setOptimistic = optimisticSeat[1];

      var pendingSeat = React.useState(false);
      var pending = pendingSeat[0];
      var setPending = pendingSeat[1];

      var errorSeat = React.useState(null);
      var error = errorSeat[0];
      var setError = errorSeat[1];

      var aliveRef = React.useRef(true);
      var timerRef = React.useRef(null);
      var buttonRef = React.useRef(null);
      var pressRef = React.useRef(null);
      var boomRef = React.useRef(null);
      var touchedRef = React.useRef(false);
      var autoCheckedRef = React.useRef(false);
      /* 长按炸开后尾随的那一次 click 要吞掉，否则开态会被它再翻回去 */
      var suppressClickRef = React.useRef(false);
      /* 本次按压是否允许蓄力/炸开：按下的瞬间定一次（读 DOM 的 data-state，最准） */
      var chargeOnRef = React.useRef(null);
      /* 投影在写入过程中可能短暂缺一帧；沿用最后一次已知值，
         别把整块开关卸载再挂回来（那一下文字和药丸会一起闪）。 */
      var lastModeRef = React.useRef(undefined);
      /* 装饰动画的相位：只在挂载时算一次，重渲染绝不改它（改 delay 会扰动相位） */
      var shimmerDelayRef = React.useRef(null);
      var breatheDelayRef = React.useRef(null);

      if (mode !== undefined) lastModeRef.current = mode;
      var stableMode = mode === undefined ? lastModeRef.current : mode;
      if (shimmerDelayRef.current === null) {
        shimmerDelayRef.current = animationPhaseDelay(clockNow() - DECOR_EPOCH, SHIMMER_PERIOD_MS);
      }
      if (breatheDelayRef.current === null) {
        breatheDelayRef.current = animationPhaseDelay(clockNow() - DECOR_EPOCH, BREATHE_PERIOD_MS);
      }

      var projectedEnabled = stableMode === undefined ? null : stableMode.enabled === true;
      var enabled = optimistic === null ? projectedEnabled === true : optimistic;

      var removed = typeof props.useSession === 'function'
        ? props.useSession(function (snapshot) { return snapshot.removed === true || snapshot.inert === true; })
        : false;
      /* 会话快照的 `blank` 就是「还没有历史消息」的真源（SessionSnapshot 声明里有它，
         见 cordis_inspect 拉到的 dsh-api-session-controller 类型）。 */
      var blank = typeof props.useSession === 'function'
        ? props.useSession(function (snapshot) { return snapshot.blank === true; })
        : false;
      /* 工具行插槽不投影 `locked`（InputBar 只给 model 槽传），这里以会话快照的
         removed/inert 为准；宿主若仍提供 locked 也一并尊重。 */
      var disabled = props.locked === true || removed === true;

      /* 卸载：清定时器，之后的异步回调一律不再落状态 */
      React.useEffect(function () {
        aliveRef.current = true;
        return function () {
          aliveRef.current = false;
          if (timerRef.current !== null) {
            clearTimeout(timerRef.current);
            timerRef.current = null;
          }
          cancelCharge();
          teardownBoom();
        };
      }, []);

      /* 窗口失焦 / 页面隐藏 / 系统级 pointercancel：一次按压可能永远等不到
         pointerup（Alt+Tab、切标签页、触屏被系统接管），必须主动收尾，
         否则 pressRef 卡住、开关一直「正在蓄力」。 */
      React.useEffect(function () {
        var win = typeof window !== 'undefined' ? window : null;
        if (!win || typeof win.addEventListener !== 'function') return undefined;
        var abortOnBlur = function () { handlePointerAbort(); };
        var abortOnHide = function () {
          if (typeof document !== 'undefined' && document && document.visibilityState === 'hidden') {
            handlePointerAbort();
          }
        };
        win.addEventListener('blur', abortOnBlur);
        win.addEventListener('pointercancel', abortOnBlur, true);
        if (typeof document !== 'undefined' && document && typeof document.addEventListener === 'function') {
          document.addEventListener('visibilitychange', abortOnHide);
        }
        return function () {
          win.removeEventListener('blur', abortOnBlur);
          win.removeEventListener('pointercancel', abortOnBlur, true);
          if (typeof document !== 'undefined' && document && typeof document.removeEventListener === 'function') {
            document.removeEventListener('visibilitychange', abortOnHide);
          }
        };
      }, []);

      /* 宿主投影追上乐观值 → 交还控制权（此后以投影为准） */
      React.useEffect(function () {
        if (optimistic === null || projectedEnabled === null) return;
        if (projectedEnabled !== optimistic) return;
        if (timerRef.current !== null) {
          clearTimeout(timerRef.current);
          timerRef.current = null;
        }
        setOptimistic(null);
        setPending(false);
      }, [projectedEnabled, optimistic]);

      /* 新对话默认开启：投影为关 + 会话还是 blank + 本会话没自动开过 + 用户没碰过。 */
      React.useEffect(function () {
        if (mode === undefined || disabled) return;
        if (blank !== true || mode.enabled !== false) return;
        if (touchedRef.current || autoCheckedRef.current) return;
        if (autoEnabled.has(props.sessionId)) return;
        autoCheckedRef.current = true;
        /* 只有真的写成功才记账：失败也记的话，这个会话就再也不会自动开 */
        write(true, {
          silent: true,
          onOk: function () { autoEnabled.mark(props.sessionId); }
        });
      }, [blank, disabled, mode === undefined ? 'none' : mode.enabled, props.sessionId]);

      function fail(message) {
        if (!aliveRef.current) return;
        setOptimistic(null);
        setPending(false);
        var text = t('failed', { message: message });
        setError(text);
        try {
          if (typeof props.reportFailure === 'function') props.reportFailure(text);
          else console.error('[' + PACKAGE_ID + '] ' + text);
        } catch (notifyError) {
          /* 提示失败不该影响回滚 */
        }
      }

      /**
       * 唯一的写入路径（手动点击与「新对话默认开启」共用）。
       * silent: 自动开启失败时不弹提示、不留错误环，只悄悄回滚。
       */
      function write(next, options) {
        var opts = options || {};
        if (!aliveRef.current) return;
        setError(null);
        setOptimistic(next);
        setPending(true);
        /* 写入超时：远端 Promise 不落地时 pending 会永远为真（按钮点不动、
           也没人告诉用户）。8s 视同失败，回滚并提示。 */
        if (timerRef.current !== null) clearTimeout(timerRef.current);
        var guardTimer = setTimeout(function () {
          timerRef.current = null;
          if (!aliveRef.current) return;
          if (opts.silent === true) {
            setOptimistic(null);
            setPending(false);
            return;
          }
          fail(t('failed', { message: t('unavailable') }));
        }, 8000);
        timerRef.current = guardTimer;
        var result;
        try {
          result = props.selectAgentTeam(next);
        } catch (errorWhileCalling) {
          result = Promise.reject(errorWhileCalling);
        }
        Promise.resolve(result).then(function (response) {
          if (!aliveRef.current) return;
          if (response && response.ok === true) {
            if (timerRef.current !== null) { clearTimeout(timerRef.current); timerRef.current = null; }
            if (typeof opts.onOk === 'function') opts.onOk();
            /* 投影可能滞后好几帧；给一个上限，超时后以投影为准，不无限假绿 */
            if (timerRef.current !== null) clearTimeout(timerRef.current);
            timerRef.current = setTimeout(function () {
              timerRef.current = null;
              if (!aliveRef.current) return;
              /* 只清「还是这次写入的那个值」的乐观态：期间用户再点过一次的话，
                 不能把新值也一起抹掉（会闪回、看起来像自己乱跳）。 */
              setOptimistic(function (current) { return current === next ? null : current; });
              setPending(false);
            }, 4000);
            return;
          }
          if (opts.silent === true) {
            if (timerRef.current !== null) { clearTimeout(timerRef.current); timerRef.current = null; }
            setOptimistic(null);
            setPending(false);
            return;
          }
          if (timerRef.current !== null) { clearTimeout(timerRef.current); timerRef.current = null; }
          fail(
            (response && response.error && response.error.message)
            || (response && response.message)
            || t('unavailable')
          );
        }, function (rejection) {
          if (!aliveRef.current) return;
          if (timerRef.current !== null) { clearTimeout(timerRef.current); timerRef.current = null; }
          if (opts.silent === true) {
            setOptimistic(null);
            setPending(false);
            return;
          }
          fail(rejection && rejection.message ? rejection.message : String(rejection));
        });
      }

      function toggle() {
        if (disabled || pending || !aliveRef.current || boomRef.current) return;
        touchedRef.current = true;
        write(!enabled);
      }

      /* ── 长按蓄力 / 炸开 / 合体 ───────────────────────────────────── */

      function now() {
        try {
          if (typeof performance !== 'undefined' && performance && typeof performance.now === 'function') {
            return performance.now();
          }
        } catch (error) { /* 落到 Date.now */ }
        return Date.now();
      }

      function cancelCharge() {
        var press = pressRef.current;
        pressRef.current = null;
        if (press && press.raf !== null && press.raf !== undefined) cancelFrame(press.raf);
        var el = buttonRef.current;
        if (el) {
          if (el.style) el.style.transform = '';
          if (el.removeAttribute) el.removeAttribute('data-charge');
        }
      }

      function startCharge() {
        var press = pressRef.current;
        var el = buttonRef.current;
        if (!press || !el) return;
        if (prefersReducedMotion()) return; /* 减少动态：不抖、不炸 */
        var tick = function () {
          var live = pressRef.current;
          if (!live || live !== press) return;
          var amount = chargeAmount(now() - live.startedAt);
          if (amount >= 1) {
            live.raf = null;
            /* 到点即结算：先让 explode() 读到开态（它自己调 cancelCharge 收尾），
               再清按压状态 —— 顺序反了 explode() 会被 chargeOn 门直接拒掉，
               表现就是「震到最大然后卡住不炸」。 */
            suppressClickRef.current = true;
            explode();
            pressRef.current = null;
            chargeOnRef.current = null;
            return;
          }
          /* 短于一瞬的按压只记时间：不写 transform、不挂 will-change，
             避免普通点击时药丸建/拆合成层（那一下看起来就是闪）。 */
          if (now() - live.startedAt >= CHARGE_DELAY_MS) {
            if (el.setAttribute) el.setAttribute('data-charge', 'true');
            /* 到点前 60ms「预紧」：缩到 0.98、抖频翻倍，随后突然炸开，反差更冲 */
            var remaining = LONG_PRESS_MS - (now() - live.startedAt);
            var tension = remaining > 0 && remaining <= 60;
            var offset = shakeOffset(amount, null, now(), tension ? 2.4 : 1);
            if (el.style) {
              var nearScale = tension ? 0.98 : chargeScale(amount);
              el.style.transform = 'translate(' + offset[0] + 'px,' + offset[1] + 'px)'
                + ' rotate(' + offset[2] + 'deg)'
                + ' scale(' + Math.round(nearScale * 1000) / 1000 + ')';
            }
          }
          live.raf = requestFrame(tick);
        };
        press.raf = requestFrame(tick);
      }

      function handlePointerDown(event) {
        if (event && typeof event.button === 'number' && event.button !== 0) return;
        /* 只有按在药丸上才蓄力：按在左侧文字上按住不炸（文字短按照常切换）。 */
        if (!insidePill(event && event.target, buttonRef.current)) return;
        if (!canStartCharge({
          disabled: disabled,
          booming: boomRef.current !== null,
          charging: pressRef.current !== null
        })) return;
        suppressClickRef.current = false;
        /* 以「肉眼看到的那个状态」为准：优先读按钮自己的 data-state（DOM 永远最新），
           props 投影偶尔晚一帧也不会误判；写入中（pending）也允许蓄力 ——
           「刚点开就长按」是最常见的手势，写入不该把动画挡掉。 */
        var liveOn = false;
        try {
          var el = buttonRef.current;
          liveOn = !!(el && typeof el.getAttribute === 'function' && el.getAttribute('data-state') === 'on');
        } catch (error) { liveOn = false; }
        var canPlay = shouldChargeSwitch({
          enabled: liveOn || enabled === true,
          disabled: disabled,
          pending: false,
          booming: boomRef.current !== null,
          charging: pressRef.current !== null
        });
        chargeOnRef.current = canPlay;
        /* 记下 pointerId：多指 / 第二根手指抬起时不能拿别人的时长去判定。 */
        pressRef.current = {
          startedAt: now(),
          raf: null,
          pointerId: event && event.pointerId !== undefined ? event.pointerId : undefined
        };
        /* 只有开态才蓄力/抖动/炸开；关态按住只当一次普通点击，松手照常开启。 */
        if (canPlay) startCharge();
      }

      function handlePointerUp(event) {
        var press = pressRef.current;
        if (!press) return;
        /* 不是这次按压按下的那根指针：忽略（否则第二根手指会把第一根的手势结算掉）。 */
        if (press.pointerId !== undefined && event && event.pointerId !== undefined
          && event.pointerId !== press.pointerId) return;
        var onAtPress = chargeOnRef.current === true;
        var duration = now() - press.startedAt;
        cancelCharge();
        /* 关态：没有蓄力也没有炸开，按多久都只算一次点击（松手即开启）。 */
        if (!onAtPress) {
          chargeOnRef.current = null;
          suppressClickRef.current = true;
          toggle();
          return;
        }
        var decision = pressDecision(duration, { reducedMotion: prefersReducedMotion() });
        if (decision === 'toggle') { chargeOnRef.current = null; toggle(); }
        else if (decision === 'explode') {
          suppressClickRef.current = true;
          explode();
          chargeOnRef.current = null;
        } else chargeOnRef.current = null;
      }

      function handlePointerAbort() {
        if (!pressRef.current) return;
        chargeOnRef.current = null;
        cancelCharge();
      }

      function handleClick(event) {
        if (suppressClickRef.current) {
          suppressClickRef.current = false;
          return;
        }
        /* 指针点击已在 pointerup 里判定；这里只接键盘（detail=0）和测试里的无参调用。 */
        if (event && typeof event.detail === 'number' && event.detail !== 0) return;
        toggle();
      }

      /** 左侧文字的短按 = 切换开关；长按不蓄力、不炸（长按只认药丸）。 */
      function handleLabelClick(event) {
        if (event && typeof event.stopPropagation === 'function') event.stopPropagation();
        if (disabled || pending) return;
        suppressClickRef.current = false;
        toggle();
      }

      function teardownBoom() {
        var boom = boomRef.current;
        if (!boom) return;
        boomRef.current = null;
        if (boom.raf !== null && boom.raf !== undefined) cancelFrame(boom.raf);
        (boom.timers || []).forEach(function (id) { clearTimeout(id); });
        var overlay = boom.overlay;
        if (overlay && overlay.parentNode && typeof overlay.parentNode.removeChild === 'function') {
          overlay.parentNode.removeChild(overlay);
        }
        var el = buttonRef.current;
        if (el && el.style) el.style.visibility = '';
      }

      /**
       * 每帧只写 transform：位移 + 自转 + 缩放，不碰 layout。
       * 偏移到 0 就代表这一片回到了自己的窗口（见 shardOffset）。
       */
      function paintShard(node, shard) {
        if (!node || !node.style) return;
        node.style.transform = shardTransform(shardOffset(shard));
      }

      /**
       * 归位：MERGE_MS 内全部同时到达、自转/缩放收敛到 0、每片回到自己的 home。
       * 到达那一帧不再「拆覆盖层」，而是把全部碎片换成一块和按钮等大的封口块
       * —— 拼好的样子必须是一个完整的按钮，不是十块带缝的碎片。
       */
      function startMerge(boom) {
        boom.mergeFrom = boom.shards.map(function (shard) {
          return { x: shard.x, y: shard.y, rot: shard.rot, scale: shard.scale };
        });
        boom.mergeStartedAt = now();
        var tick = function () {
          if (boomRef.current !== boom) return;
          var amount = mergeAmount(now() - boom.mergeStartedAt);
          var plan = mergeFrame(amount, boom.rect, boom.shards.length);
          if (plan.phase === 'seal') {
            boom.raf = null;
            sealMerge(boom, plan.seal);
            return;
          }
          boom.shards.forEach(function (shard, index) {
            var from = boom.mergeFrom[index];
            var homeX = shard.homeX + shard.w / 2;
            var homeY = shard.homeY + shard.h / 2;
            shard.x = from.x + (homeX - from.x) * amount;
            shard.y = from.y + (homeY - from.y) * amount;
            /* 自转必须收敛到 0：带着角度归位的碎片，角会顶出/缩进原位 */
            shard.rot = from.rot * (1 - amount);
            shard.scale = from.scale + (1 - from.scale) * amount;
            /* 圆角不再收平（每片永远是同一颗胶囊的窗口），只有 transform 在收 */
            paintShard(boom.nodes[index], shard);
          });
          boom.raf = requestFrame(tick);
        };
        boom.raf = requestFrame(tick);
      }

      /**
       * 归位完成的那一帧：撤掉全部碎片，换成一块和按钮 rect 完全等大的封口块。
       * 窗口模型下 10 片的并集已经是那颗胶囊了（片段之间还叠着 1px），
       * 但十层独立合成在交界处仍可能留下半像素的抗锯齿接痕；封口块是一整块
       * 实心胶囊 —— 没有边、没有缝，形状严格就是按钮本身，换上去这一帧不可见。
       */
      function sealMerge(boom, sealBox) {
        var overlay = boom.overlay;
        boom.nodes.forEach(function (node) {
          if (node && node.parentNode && typeof node.parentNode.removeChild === 'function') {
            node.parentNode.removeChild(node);
          }
        });
        boom.nodes.length = 0;
        boom.shards.length = 0;
        var seal = createSealNode(typeof document !== 'undefined' ? document : null, sealBox);
        if (seal && overlay && typeof overlay.appendChild === 'function') overlay.appendChild(seal);
        boom.seal = seal;
        boom.sealedAt = now();
        boom.timers.push(setTimeout(function () {
          if (boomRef.current !== boom) return;
          finishBoom(boom);
        }, ASSEMBLE_HOLD_MS));
      }

      /**
       * 封口块停够之后：真按钮在它底下同时出现，覆盖层整体淡出再拆 ——
       * 衔接处是「按钮 → 按钮」，中间不出现空帧，所以不会闪。
       */
      function finishBoom(boom) {
        var el = buttonRef.current;
        if (el && el.style) el.style.visibility = '';
        var overlay = boom.overlay;
        if (overlay && overlay.style) {
          overlay.style.transition = 'opacity ' + SEAL_FADE_MS + 'ms ease';
          overlay.style.opacity = '0';
        }
        boom.timers.push(setTimeout(function () {
          if (boomRef.current !== boom) return;
          teardownBoom();
        }, SEAL_FADE_MS + 20));
      }

      function explode() {
        if (boomRef.current) return;
        /* 兜底：只有开态允许炸开（关态的任何路径都不该走到这里）。 */
        if (chargeOnRef.current !== true) return;
        cancelCharge();
        var el = buttonRef.current;
        var body = typeof document !== 'undefined' ? document.body : null;
        if (!el || typeof el.getBoundingClientRect !== 'function' || !body || typeof document.createElement !== 'function') return;
        var rect;
        try { rect = el.getBoundingClientRect(); } catch (error) { return; }
        if (!rect || !(rect.width >= 8) || !(rect.height >= 6)) return;

        /* cancelCharge 清掉 transform 后量到的是未缩放布局盒；残片按蓄满时的
           scale 放大一圈，第一帧就和蓄力中的按钮同大，看不出跳变。 */
        var startScale = chargeScale(1);
        var centreX = rect.left + rect.width / 2;
        var centreY = rect.top + rect.height / 2;
        /* 开关走「一颗胶囊被切开的窗口」：每片元素都和按钮一样大、只用
           clip-path 露出自己那一格。碎片自带胶囊弧线，并集就是按钮原形。 */
        var slices = slicePillWindows(rect, SLICE_COLS, SLICE_ROWS);
        var overlay = document.createElement('div');
        overlay.className = 'dsh-att__boom';
        overlay.setAttribute('aria-hidden', 'true');
        overlay.setAttribute('data-dsh-att', 'boom');
        if (overlay.style) {
          overlay.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:' + OVERLAY_Z
          + ';overflow:hidden;contain:layout style paint';
        }

        var nodes = [];
        var shards = slices.map(function (slice, index) {
          /* 每片都是「整颗胶囊 + 一个窗口」：同一条渐变、同一个圆角，
             拼回去时没有色差、没有方角，也没有发丝缝。 */
          var node = document.createElement('div');
          node.className = 'dsh-att__shard';
          if (node.style) {
            var shell = shardWindowStyle(rect, slice);
            node.style.position = shell.position;
            node.style.left = shell.left;
            node.style.top = shell.top;
            node.style.width = shell.width;
            node.style.height = shell.height;
            node.style.background = shell.background;
            node.style.border = '0';
            node.style.borderRadius = shell.borderRadius;
            node.style.clipPath = shell.clipPath;
            node.style.transformOrigin = shell.transformOrigin;
            node.style.boxShadow = 'none';
            node.style.willChange = 'transform';
          }
          nodes.push(node);
          if (typeof overlay.appendChild === 'function') overlay.appendChild(node);

          var homeCenterX = slice.homeX + slice.w / 2;
          var homeCenterY = slice.homeY + slice.h / 2;
          var dx = homeCenterX - centreX;
          var dy = homeCenterY - centreY;
          var length = Math.sqrt(dx * dx + dy * dy) || 1;
          /* 飞散时长缩短到 1.1s：速度同比压低，碎片还能留在视口里看得见 */
          var speed = 360 + Math.random() * 380;
          var shard = {
            index: index,
            /* 窗口在视口里的原位：归位到 0 偏移就是「各归各位」 */
            homeX: slice.homeX,
            homeY: slice.homeY,
            /* 起点 = 蓄满缩放后的切片中心：与蓄力中的按钮完全重合 */
            x: centreX + dx * startScale,
            y: centreY + dy * startScale,
            w: slice.w,
            h: slice.h,
            vx: (dx / length) * speed + (Math.random() * 2 - 1) * 90,
            vy: (dy / length) * speed - 180 - Math.random() * 210,
            rot: (Math.random() * 2 - 1) * 8,
            spin: (Math.random() * 2 - 1) * 420,
            scale: startScale
          };
          paintShard(node, shard);
          return shard;
        });

        if (el.style) el.style.visibility = 'hidden';
        body.appendChild(overlay);

        var viewport = {
          width: (typeof window !== 'undefined' && window.innerWidth) || 0,
          height: (typeof window !== 'undefined' && window.innerHeight) || 0
        };
        var startedAt = now();
        var boom = {
          overlay: overlay,
          nodes: nodes,
          shards: shards,
          rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
          startedAt: startedAt,
          lastAt: startedAt,
          raf: null,
          timers: []
        };
        boomRef.current = boom;
        var frame = function () {
          if (boomRef.current !== boom) return;
          var stamp = now();
          var dt = (stamp - boom.lastAt) / 1000;
          boom.lastAt = stamp;
          if (stamp - boom.startedAt >= FLY_MS) {
            boom.raf = null;
            startMerge(boom);
            return;
          }
          boom.shards.forEach(function (shard) {
            var effectiveW = shard.w * shard.scale;
            var effectiveH = shard.h * shard.scale;
            var next = stepShard({
              x: shard.x - effectiveW / 2,
              y: shard.y - effectiveH / 2,
              vx: shard.vx,
              vy: shard.vy,
              rot: shard.rot,
              spin: shard.spin,
              w: effectiveW,
              h: effectiveH
            }, dt, viewport, { gravity: GRAVITY, restitution: RESTITUTION });
            shard.x = next.x + effectiveW / 2;
            shard.y = next.y + effectiveH / 2;
            shard.vx = next.vx;
            shard.vy = next.vy;
            shard.rot = next.rot;
            paintShard(boom.nodes[shard.index], shard);
          });
          boom.raf = requestFrame(frame);
        };
        boom.raf = requestFrame(frame);
      }

      /* 首次挂载就没有投影 → fail-open 不渲染；已经渲染过的沿用最后一次已知值，
         避免投影短暂缺一帧时整块被卸载又挂回来（文字和药丸会一起闪）。 */
      if (stableMode === undefined) return null;

      var stateText = enabled ? t('on') : t('off');
      var title = error || (t('label') + ' · ' + stateText);
      var className = 'dsh-att__switch'
        + (pending ? ' dsh-att__switch--busy' : '')
        + (error ? ' dsh-att__switch--error' : '');

      /* 装饰层的两态取值集中在一处（CSS 负责动画声明，这里负责"只切 opacity/可见性"）
         —— 样式表万一被宿主覆盖掉，内联值也能保证不出现"渐变字和灰字同时亮"的闪。 */
      var deco = decorationFrame(enabled);

      var button = React.createElement('button', {
        ref: buttonRef,
        type: 'button',
        role: 'switch',
        'aria-checked': enabled,
        /* role=switch 只认 aria-checked；再给 aria-pressed 会被读屏念成
           「switch on pressed」双重状态，这里不再输出。 */
        'aria-label': t('label'),
        'aria-busy': pending ? 'true' : undefined,
        'aria-disabled': disabled ? 'true' : undefined,
        'data-dsh-att': 'switch',
        'data-state': enabled ? 'on' : 'off',
        'data-busy': pending ? 'true' : 'false',
        'data-error': error ? 'true' : 'false',
        className: className,
        disabled: disabled,
        title: title,
        onClick: handleClick
      }, React.createElement('span', {
        className: 'dsh-att__glow',
        style: {
          animationDelay: breatheDelayRef.current,
          visibility: deco.glowVisible ? 'visible' : 'hidden'
        }
      }),
      React.createElement('span', { className: 'dsh-att__track', 'aria-hidden': 'true' },
        React.createElement('span', {
          className: 'dsh-att__onfill',
          'aria-hidden': 'true',
          style: { opacity: deco.trackFillOpacity }
        }),
        React.createElement('span', { className: 'dsh-att__knob' })
      ));

      var announcement = error
        ? React.createElement('span', { className: 'dsh-att__sr', role: 'status' }, error)
        : null;

      /* 两层常驻：关态看灰字、开态看渐变流光字，切换只动 opacity。
         文字自己接短按（切换），但长按蓄力只认药丸：见 handlePointerDown 的 insidePill。 */
      var labelText = t('label');
      var label = React.createElement('span', {
        className: 'dsh-att__label',
        'data-dsh-att': 'label',
        title: title,
        'aria-hidden': 'true',
        onClick: disabled ? undefined : handleLabelClick
      },
      React.createElement('span', {
        className: 'dsh-att__label-plain',
        style: { opacity: deco.labelPlainOpacity }
      }, labelText),
      React.createElement('span', {
        className: 'dsh-att__label-grad',
        style: {
          animationDelay: shimmerDelayRef.current,
          opacity: deco.labelGradientOpacity
        }
      }, labelText));

      /* 手势挂在整颗控件上：药丸和左侧文字都能按住蓄力（关态尤其重要） */
      return React.createElement('span', {
        className: 'dsh-att',
        'data-state': enabled ? 'on' : 'off',
        'data-locked': disabled ? 'true' : 'false',
        onPointerDown: disabled ? undefined : handlePointerDown,
        onPointerUp: disabled ? undefined : handlePointerUp,
        onPointerLeave: disabled ? undefined : handlePointerAbort,
        onPointerCancel: disabled ? undefined : handlePointerAbort
      }, label, button, announcement);
    }

/* ── 发送按钮特效（客户端 DOM 层，只在浏览器里生效） ────────────────
     * 这套东西不挂在 React 树上：宿主渲染发送按钮的时机由它自己决定，我们只
     * 做三件事 —— 给「真能发送」的按钮上蓝调柔光、短按照常交给宿主发送、长按
     * 到点炸成碎片再飞回来拼成按钮（拼好后停一拍，再恢复真实按钮）。
     *
     * 四条纪律：
     *   1. 只在可交互时挂特效：disabled / aria-disabled / 不在 composer 里 /
     *      已经变成停止按钮（class 不再 `_primary`）的，一律不碰，短按继续交给宿主。
     *   2. 短按（< SEND_LONG_PRESS_MS）绝不炸，正常发送；长按到点炸开，并且这
     *      一次绝不放出去 —— 炸开时挂一次性 capture click，吞掉随后那次发送。
     *   3. 指针移出 / pointercancel / 窗口失焦，立刻清掉蓄力、定时器与 rAF。
     *   4. 炸开时把真实按钮藏起来（visibility:hidden），碎片归位后恢复；按钮被
     *      宿主重新挂载或特效被释放时，也把隐藏态清干净。
     */

    /* ── 发送按钮的碎片：一个「被切开的胶囊窗口」 ───────────────────────
     * 用户原话：「发送按钮是原型，你就让它炸成三角形啊，现在炸成长条拼回去
     * 成正方形再变原型很突兀」。所以碎片不再是一格一格的矩形，而是：
     *   - 每片元素和按钮**一样大**、同一条渐变、border-radius:999px；
     *   - 只用 clip-path: inset(...) 露出自己那一格。
     * 于是碎片天生带胶囊的弧边，并集回到原位就是一个胶囊 —— 中间态永远是
     * 胶囊的一部分，不会出现「长条 → 正方形 → 胶囊」。
     */

    /** 切片：6 列 × 2 行 = 12 片（每片都有清晰形状，不是细长条）。 */
    var SEND_SLICE_COLS = 6;
    var SEND_SLICE_ROWS = 2;
    /** 相邻切片互相压住 0.8px：亚像素取整也不会露出发丝缝。 */
    var SEND_SLICE_OVERLAP = 0.8;
    /** 飞散时长（ms）：保持 700ms 左右的「炸开 → 收回」。 */
    var SEND_FLY_MS = 640;
    /** 归位时长（ms）：比飞散短、配 easeIn 吸回去更有「哐」的一下。 */
    var SEND_MERGE_MS = 150;
    /* 炸开手感：两段速度 / 落点停顿 / 起飞拉伸 / 错帧 / 拼好后的"哐" */
    /* 飞散曲线用回原版单段缓出（1.2.x 的 2.7 次方），不再做两段冲刺 */
    var SEND_STRETCH = 0.12;
    var SEND_STRETCH_MS = 60;
    var SEND_FAR_ALPHA = 0.88;
    var SEND_STAGGER_MS = 12;
    var SEND_SEAL_MS = 90;
    var SEND_SEAL_PULSE = 0.02;
    var SEND_HOLD_BREATH = 0.008;
    var SEND_FADE_MS = 120;
    /** 自转上限（deg）：±25° 以内，太大会把弧边甩出原位。 */
    var SEND_SPIN_MAX_DEG = 25;
    /** 胶囊圆角（给满 999px）：碎片与封口块共用。 */
    var SEND_PILL_RADIUS = 999;
    /** 发送按钮的浅蓝渐变：左上角不发暗、右下角也不落到深蓝。 */
    var SEND_PILL_GRADIENT = 'linear-gradient(135deg,#9db8ff 0%,#7d9bff 38%,#6a8bff 68%,#5c7cf5 100%)';
    /** hover 再亮一档（整体浅一截，不是把左边调更暗）。 */
    var SEND_PILL_GRADIENT_HOVER = 'linear-gradient(135deg,#b1c9ff 0%,#93afff 38%,#809dff 68%,#7191fb 100%)';
    /** 添加文件/命令按钮（+）的浅黄渐变：和发送按钮同构，只是底色换成暖黄。 */
    var AUX_PILL_GRADIENT = 'linear-gradient(135deg,#f9e7b1 0%,#f2d78d 38%,#e9c96f 68%,#dcb654 100%)';
    var AUX_PILL_GRADIENT_HOVER = 'linear-gradient(135deg,#fbeec4 0%,#f6e0a1 38%,#eed383 68%,#e2c066 100%)';
    /** 审批卡「拒绝」的红色渐变：和发送按钮同一条 135° 四段结构，只是换成暗一档的红。 */
    var DANGER_PILL_GRADIENT = 'linear-gradient(135deg,#ff9c9c 0%,#f4707c 38%,#e05363 68%,#c93b4d 100%)';
    var DANGER_PILL_GRADIENT_HOVER = 'linear-gradient(135deg,#ffb0b0 0%,#f8838e 38%,#e86675 68%,#d44a5c 100%)';
    /** 窗口下沿的反弹：DOM 画不出窗口外面，碎片飞过下边框只会被裁掉，
        所以在下沿留 6px 余量、越过的那段位移按 0.55 折回去（像撞到边框弹一下）。 */
    var SEND_EDGE_MARGIN = 6;
    var SEND_BOUNCE = 0.55;

    function roundHundred(value) {
      return Math.round((Number(value) || 0) * 100) / 100;
    }

    /**
     * 越界折返：value 超过 limit 时，把超出部分按 bounce 系数折回来。
     * 碎片飞出窗口下沿会被裁掉（DOM 渲染不出窗口外），折返后看起来是
     * 撞到下边框弹了一下，而不是被一刀切平。
     */
    function bounceAtEdge(value, limit, bounce) {
      var current = Number(value);
      var edge = Number(limit);
      if (!isFinite(current) || !isFinite(edge) || !(edge > 0)) return value;
      if (current <= edge) return value;
      var factor = isFinite(bounce) && Number(bounce) > 0 && Number(bounce) < 1 ? Number(bounce) : 0.55;
      return edge - (current - edge) * factor;
    }

    /**
     * 把按钮 rect 切成 6×2 扇「窗口」：每扇碎片都是一整块胶囊，只露自己那一格。
     * overlap 让相邻窗口互相压住一点（0.6~1px），并集仍是完整胶囊。
     */
    function sliceSendWindows(rect, cols, rows, overlap) {
      var columns = Math.max(1, Math.floor(Number(cols) || 1));
      var lines = Math.max(1, Math.floor(Number(rows) || 1));
      var box = rect || {};
      var left = Number(box.left) || 0;
      var top = Number(box.top) || 0;
      var width = Math.max(0, Number(box.width) || 0);
      var height = Math.max(0, Number(box.height) || 0);
      var bleed = Math.max(0, Number(overlap) || 0);
      var cellWidth = width / columns;
      var cellHeight = height / lines;
      var slices = [];
      for (var row = 0; row < lines; row += 1) {
        for (var col = 0; col < columns; col += 1) {
          var x0 = Math.max(0, roundHundred(col * cellWidth - bleed));
          var x1 = Math.min(width, roundHundred((col + 1) * cellWidth + bleed));
          var y0 = Math.max(0, roundHundred(row * cellHeight - bleed));
          var y1 = Math.min(height, roundHundred((row + 1) * cellHeight + bleed));
          slices.push({
            index: slices.length,
            col: col,
            row: row,
            /* 碎片元素的盒子 == 按钮盒子（胶囊窗口模型的关键） */
            boxLeft: roundHundred(left),
            boxTop: roundHundred(top),
            boxWidth: roundHundred(width),
            boxHeight: roundHundred(height),
            /* 自己那一格（按钮局部坐标，不含重叠） */
            cellLeft: roundHundred(col * cellWidth),
            cellTop: roundHundred(row * cellHeight),
            cellWidth: roundHundred(cellWidth),
            cellHeight: roundHundred(cellHeight),
            /* 可见窗口（含重叠）在元素局部坐标里的中心 → transform-origin */
            originX: roundHundred((x0 + x1) / 2),
            originY: roundHundred((y0 + y1) / 2),
            /* home 用视口坐标：飞行 / 归位都相对它算位移 */
            homeCX: roundHundred(left + (x0 + x1) / 2),
            homeCY: roundHundred(top + (y0 + y1) / 2),
            /* clip-path: inset(top right bottom left)，带重叠 */
            clip: {
              top: roundHundred(y0),
              right: roundHundred(width - x1),
              bottom: roundHundred(height - y1),
              left: roundHundred(x0)
            }
          });
        }
      }
      return slices;
    }

    /** 碎片节点：和按钮等大的胶囊，只用 clip-path 露自己那一格。 */
    function createSendShardNode(doc, rect, slice) {
      if (!doc || typeof doc.createElement !== 'function' || !slice) return null;
      var node = doc.createElement('div');
      node.className = 'dsh-att-fx__shard';
      if (node.setAttribute) node.setAttribute('aria-hidden', 'true');
      var clip = slice.clip;
      var pattern = 'inset(' + clip.top + 'px ' + clip.right + 'px ' + clip.bottom + 'px ' + clip.left + 'px)';
      if (node.style) {
        node.style.position = 'absolute';
        node.style.left = (Number(rect && rect.left) || 0) + 'px';
        node.style.top = (Number(rect && rect.top) || 0) + 'px';
        node.style.width = slice.boxWidth + 'px';
        node.style.height = slice.boxHeight + 'px';
        node.style.borderRadius = SEND_PILL_RADIUS + 'px';
        node.style.background = SEND_PILL_GRADIENT;
        node.style.border = '0';
        node.style.boxShadow = 'none';
        node.style.pointerEvents = 'none';
        node.style.willChange = 'transform';
        node.style.transformOrigin = slice.originX + 'px ' + slice.originY + 'px';
        node.style.clipPath = pattern;
        /* 老 Chromium 壳子偶尔只认带前缀的那条 */
        node.style.webkitClipPath = pattern;
      }
      return node;
    }

    /**
     * 一片碎片的飞行向量（纯函数）：沿「碎片中心 - 按钮中心」径向散开，
     * 方向带 ±14° 扰动、距离带随机，自转限制在 ±SEND_SPIN_MAX_DEG。
     */
    function sendShardVector(rect, slice, random) {
      var roll = typeof random === 'function' ? random : Math.random;
      var box = rect || {};
      var centreX = (Number(box.left) || 0) + (Number(box.width) || 0) / 2;
      var centreY = (Number(box.top) || 0) + (Number(box.height) || 0) / 2;
      var dx = (Number(slice && slice.homeCX) || 0) - centreX;
      var dy = (Number(slice && slice.homeCY) || 0) - centreY;
      var length = Math.sqrt(dx * dx + dy * dy);
      /* 正中心那一片没有方向：给个朝上的默认值，免得除以 0 */
      var dirX = length > 0.001 ? dx / length : 0;
      var dirY = length > 0.001 ? dy / length : -1;
      var spread = (roll() * 2 - 1) * (Math.PI / 13);
      var cos = Math.cos(spread);
      var sin = Math.sin(spread);
      var reach = 96 + Math.max(Number(box.width) || 0, Number(box.height) || 0) * (0.78 + roll() * 1.25);
      return {
        dirX: Math.round((dirX * cos - dirY * sin) * 1000) / 1000,
        dirY: Math.round((dirX * sin + dirY * cos) * 1000) / 1000,
        dist: Math.round(reach),
        rot: Math.round((roll() * 2 - 1) * SEND_SPIN_MAX_DEG * 10) / 10
      };
    }

    /**
     * 封口块：归位那一帧顶替全部碎片的整块胶囊。位置/尺寸严格 == 按钮 rect，
     * 圆角 999px、同一条渐变、无 border、无阴影 —— 它出现时「就是按钮本身」。
     */
    function createSendSealNode(doc, rect) {
      var box = sealRect(rect);
      if (!doc || typeof doc.createElement !== 'function') return null;
      var node = doc.createElement('div');
      node.className = 'dsh-att-fx__seal';
      if (node.setAttribute) node.setAttribute('aria-hidden', 'true');
      if (node.style) {
        node.style.position = 'absolute';
        node.style.left = box.left + 'px';
        node.style.top = box.top + 'px';
        node.style.width = box.width + 'px';
        node.style.height = box.height + 'px';
        node.style.borderRadius = box.borderRadius + 'px';
        node.style.background = SEND_PILL_GRADIENT;
        node.style.border = '0';
        node.style.padding = '0';
        node.style.margin = '0';
        node.style.boxShadow = 'none';
        node.style.pointerEvents = 'none';
      }
      return node;
    }

    /**
     * 拼好那一帧的换块动作：**先挂封口块，再撤碎片**，顺序写死，
     * 中间不会出现「碎片没了、块还没上」的空帧。返回封口块。
     */
    function swapSendSeal(overlay, nodes, seal) {
      var list = nodes || [];
      if (seal && overlay && typeof overlay.appendChild === 'function') overlay.appendChild(seal);
      for (var i = 0; i < list.length; i += 1) {
        var node = list[i];
        if (node && node.parentNode && typeof node.parentNode.removeChild === 'function') {
          node.parentNode.removeChild(node);
        }
      }
      list.length = 0;
      return seal;
    }

    /** 发送按钮的样式：浅蓝渐变（左上角必须亮）+ 柔和发光带 + 掠光 + 呼吸光。 */
    var SEND_FX_CSS = [
      '/* 发送按钮：浅蓝渐变（左上角必须亮）+ 柔和发光带 + 掠光 + 呼吸光 */',
      '[data-attfx]{position:relative;isolation:isolate;overflow:hidden!important;border:0!important;'
        + 'background:' + SEND_PILL_GRADIENT + '!important;'
        + 'color:#fff!important;text-shadow:0 1px 2px rgba(26,44,104,.34)!important;'
        + 'box-shadow:inset 0 1px 0 rgba(255,255,255,.34),0 2px 10px rgba(74,110,220,.24),0 0 20px rgba(150,180,255,.28)!important;'
        + 'transition:background .24s ease,box-shadow .24s ease,transform .16s ease!important}',
      '[data-attfx]:disabled{opacity:.5!important}',
      '[data-attfx]:hover:not(:disabled){background:' + SEND_PILL_GRADIENT_HOVER + '!important}',
      /* 柔和发光带：顶部一层模糊光晕，浅蓝、没有硬边 */
      '[data-attfx]::before{content:"";position:absolute;inset:-40% -18% auto -18%;height:150%;border-radius:inherit;'
        + 'z-index:0;pointer-events:none;filter:blur(10px);'
        + 'background:radial-gradient(65% 78% at 26% 2%,rgba(196,214,255,.5) 0%,rgba(184,208,255,.24) 38%,rgba(184,208,255,0) 74%)}',
      /* 掠光：一条柔白高光沿按钮扫过（模糊 + 透明收尾） */
      '[data-attfx]::after{content:"";position:absolute;top:-30%;bottom:-30%;left:0;width:46%;pointer-events:none;z-index:0;'
        + 'filter:blur(3px);'
        + 'background:linear-gradient(90deg,rgba(255,255,255,0) 0%,rgba(255,255,255,.34) 45%,rgba(255,255,255,0) 100%);'
        + 'transform:translateX(-180%) rotate(8deg)}',
      '[data-attfx] svg{position:relative;z-index:1}',
      /* 浅蓝底上白图标容易糊：给图标一枚很轻的投影兜住对比度 */
      '[data-attfx] svg{filter:drop-shadow(0 1px 1.6px rgba(20,38,92,.42))}',
      '[data-attfx][data-send-motion="in"]{animation:dshAttIn .32s cubic-bezier(.2,.7,.3,1) both}',
      /* 蓄力：抖动 + 随蓄力进度轻微放大（--dsh-att-scale 由 rAF 每帧写） */
      '[data-attfx][data-send-motion="charge"]{animation:dshAttShake .16s linear infinite;'
        + 'scale:var(--dsh-att-scale,1);'
        + 'box-shadow:inset 0 1px 0 rgba(255,255,255,.38),0 2px 12px rgba(74,110,220,.30),0 0 22px rgba(170,198,255,.52)!important}',
      /* 炸开瞬间：真实按钮先藏起来，碎片归位后再放回来 */
      '[data-attfx][data-send-burst="true"]{visibility:hidden!important}',
      '.dsh-att-fx__boom{position:fixed;inset:0;pointer-events:none;overflow:hidden}',
      /* 碎片：和按钮同一条浅蓝渐变、无光晕（光晕会顺着接缝照出来） */
      '.dsh-att-fx__shard{position:absolute;pointer-events:none;border:0;border-radius:999px;'
        + 'box-shadow:none;background:' + SEND_PILL_GRADIENT + ';will-change:transform}',
      /* 封口块：一整块胶囊，没有边、没有缝 */
      '.dsh-att-fx__seal{position:absolute;pointer-events:none;border:0;border-radius:999px;'
        + 'box-shadow:none;background:' + SEND_PILL_GRADIENT + '}',
      '@keyframes dshAttBreathe{0%,100%{box-shadow:inset 0 1px 0 rgba(255,255,255,.34),0 2px 10px rgba(74,110,220,.22),0 0 16px rgba(160,190,255,.24)}'
        + '50%{box-shadow:inset 0 1px 0 rgba(255,255,255,.40),0 2px 14px rgba(74,110,220,.30),0 0 24px rgba(184,208,255,.42)}}',
      '@keyframes dshAttGlow{0%,100%{opacity:.55}50%{opacity:1}}',
      '@keyframes dshAttSheen{0%{transform:translateX(-180%) rotate(8deg)}55%,100%{transform:translateX(320%) rotate(8deg)}}',
      '@keyframes dshAttIn{from{opacity:0;transform:scale(.82)}to{opacity:1;transform:scale(1)}}',
      '@keyframes dshAttShake{0%,100%{transform:translate(0,0) rotate(0)}'
        + '25%{transform:translate(-1.2px,.8px) rotate(-.6deg)}'
        + '50%{transform:translate(1.1px,-.9px) rotate(.5deg)}'
        + '75%{transform:translate(-.7px,-.5px) rotate(-.3deg)}}',
      '@media (prefers-reduced-motion:no-preference){'
        + '[data-attfx]{animation:dshAttBreathe 3.8s ease-in-out infinite}'
        + '[data-attfx]::before{animation:dshAttGlow 4.6s ease-in-out infinite}'
        + '[data-attfx]::after{animation:dshAttSheen 4.2s ease-in-out infinite}}',
      '@media (prefers-reduced-motion:reduce){'
        + '[data-attfx],[data-attfx]::before,[data-attfx]::after{animation:none!important}'
        + '[data-attfx]::after{opacity:0!important}'
        + '[data-attfx][data-send-motion="charge"]{animation:none!important}}',

      /* ── 添加文件/命令按钮（+）：同一套特效，浅黄配色，长按改「整颗震动旋转」 ── */
      '/* 添加文件/命令按钮：浅黄渐变 + 暖色发光带 + 掠光 + 呼吸光 */',
      '[data-attfx-aux="true"]{position:relative;isolation:isolate;overflow:hidden!important;border:0!important;'
        + 'background:' + AUX_PILL_GRADIENT + '!important;'
        + 'color:#4a3308!important;text-shadow:none!important;'
        + 'box-shadow:inset 0 1px 0 rgba(255,255,255,.42),0 2px 9px rgba(186,142,52,.30),0 0 18px rgba(248,222,150,.40)!important;'
        + 'transition:background .24s ease,box-shadow .24s ease,transform .16s ease!important}',
      '[data-attfx-aux="true"]:disabled{opacity:.5!important}',
      '[data-attfx-aux="true"]:hover:not(:disabled){background:' + AUX_PILL_GRADIENT_HOVER + '!important}',
      /* 兜底：装饰属性还没挂上时（切会话重建 DOM 的首帧）先给同一条渐变，
         避免肉眼看到「原生按钮 → 我们的按钮」的切换闪。用 _add 类名 token 精确定位，
         不会误伤同样 aria-haspopup=listbox 的模型菜单按钮。 */
      '[data-composer-card] button[class*="_add"]:not([data-attfx-aux]){background:' + AUX_PILL_GRADIENT + '!important;'
        + 'color:#4a3308!important;border:0!important;'
        + 'box-shadow:inset 0 1px 0 rgba(255,255,255,.42),0 2px 9px rgba(186,142,52,.30)!important}',
      '[data-composer-card] button[class*="_add"]:not([data-attfx-aux]) svg{color:#4a3308!important}',
      /* 兜底仅覆盖「类名尾巴正好是 _primary」的按钮，和 JS 的 `_primary$` 判定对齐，
         不会把 _primaryGhost / _primaryHover 之类的同前缀类误刷成主按钮蓝。 */
      '[data-composer-card] button[class$="_primary"]:not([data-attfx]),'
        + '[data-composer-card] button[class*="_primary "]:not([data-attfx]){background:' + SEND_PILL_GRADIENT + '!important;'
        + 'color:#fff!important;border:0!important;'
        + 'box-shadow:inset 0 1px 0 rgba(255,255,255,.34),0 2px 10px rgba(74,110,220,.24)!important}',
      '[data-attfx-aux="true"]::before{content:"";position:absolute;inset:-40% -18% auto -18%;height:150%;border-radius:inherit;'
        + 'z-index:0;pointer-events:none;filter:blur(10px);'
        + 'background:radial-gradient(65% 78% at 26% 2%,rgba(255,247,214,.62) 0%,rgba(255,238,186,.30) 38%,rgba(255,238,186,0) 74%)}',
      '[data-attfx-aux="true"]::after{content:"";position:absolute;top:-30%;bottom:-30%;left:0;width:46%;pointer-events:none;z-index:0;'
        + 'filter:blur(3px);'
        + 'background:linear-gradient(90deg,rgba(255,255,255,0) 0%,rgba(255,252,236,.46) 45%,rgba(255,255,255,0) 100%);'
        + 'transform:translateX(-180%) rotate(8deg)}',
      '[data-attfx-aux="true"] svg{position:relative;z-index:1;color:#4a3308!important;'
        + 'filter:drop-shadow(0 1px 1px rgba(255,255,255,.55))}',
      '[data-attfx-aux="true"][data-send-motion="in"]{animation:dshAttIn .32s cubic-bezier(.2,.7,.3,1) both}',
      /* 长按：整颗按钮绕圆心连续旋转（不是左右摆动），幅度也更大 */
      '[data-attfx-aux="true"][data-send-motion="charge"]{animation:dshAuxSpin var(--dsh-aux-spin,.38s) linear infinite!important;'
        + 'box-shadow:inset 0 1px 0 rgba(255,255,255,.46),0 2px 11px rgba(186,142,52,.34),0 0 22px rgba(248,222,150,.58)!important}',
      '[data-attfx-aux="true"][data-send-burst="true"]{visibility:hidden!important}',
      /* 碎片与封口块沿用同一条浅黄渐变 */
      '.dsh-att-fx__boom--aux .dsh-att-fx__shard,.dsh-att-fx__boom--aux .dsh-att-fx__seal{background:' + AUX_PILL_GRADIENT + '!important}',
      /* 花瓣形保留（用户点名的形状），但去掉描边与内外双层发光：
         8 片收缩叠合时接缝的亮边会连闪几下。 */
      '.dsh-att-fx__boom--aux .dsh-att-fx__shard{'
        + 'border-radius:62% 38% 55% 45% / 50% 58% 42% 50%!important;'
        + 'border:0!important;box-shadow:none!important}',
      /* 炸开瞬间的装饰层：扩散光环 + 金色微尘（见 installAuxEffects 的 spawnDecor） */
      '@keyframes dshAuxRing{0%{opacity:.9;transform:translate(-50%,-50%) scale(.42)}72%{opacity:.24}100%{opacity:0;transform:translate(-50%,-50%) scale(2.7)}}',
      '.dsh-att-fx__ring--aux{position:fixed;border-radius:50%;pointer-events:none;'
        + 'border:2px solid rgba(255,238,182,.92);'
        + 'box-shadow:0 0 22px rgba(248,214,120,.78),inset 0 0 18px rgba(255,241,192,.55);'
        + 'animation:dshAuxRing .84s cubic-bezier(.2,.7,.3,1) both}',
      '@keyframes dshAuxSpark{0%{opacity:1;transform:translate(-50%,-50%) scale(.7)}'
        + '100%{opacity:0;transform:translate(calc(-50% + var(--dsh-sx)),calc(-50% + var(--dsh-sy))) scale(.14)}}',
      '.dsh-att-fx__spark--aux{position:fixed;width:5px;height:5px;border-radius:50%;pointer-events:none;'
        + 'background:radial-gradient(circle at 35% 35%,#fffdf2,#f6d98c 58%,rgba(230,190,90,0) 100%);'
        + 'box-shadow:0 0 8px rgba(250,224,150,.9);animation:dshAuxSpark .8s cubic-bezier(.15,.6,.3,1) both}',
      /* 拼好那一下不再弹：发送按钮那边是"拼上即封口"，加缩放/提亮会在接缝处闪一下 */
      '@keyframes dshAuxSeal{0%{transform:scale(1.16);filter:brightness(1.18)}55%{transform:scale(.97)}100%{transform:scale(1);filter:brightness(1)}}',
      /* 保留 keyframes 供旧产物引用，但不再挂到封口块上；衔接靠"按钮先回来、封口块再淡出" */
      '@keyframes dshAuxSpin{from{transform:rotate(0deg)}to{transform:rotate(360deg)}}',
      /* 炸开时飞出的小亮点（不属于拼接几何，纯装饰） */
      '@keyframes dshAuxChip{0%{opacity:1;transform:translate(-50%,-50%) scale(1)}'
        + '55%{opacity:.9}100%{opacity:0;transform:translate(calc(-50% + var(--dsh-cx)),calc(-50% + var(--dsh-cy))) scale(.2)}}',
      '.dsh-att-fx__chip--aux{position:fixed;width:7px;height:7px;border-radius:50%;pointer-events:none;'
        + 'background:radial-gradient(circle at 34% 32%,#fffef7,#fbe6a8 46%,#e8c46a 78%,rgba(232,196,106,0) 100%);'
        + 'box-shadow:0 0 10px rgba(252,232,166,.95);animation:dshAuxChip .95s cubic-bezier(.12,.62,.28,1) both}',
      '@keyframes dshAuxBreathe{0%,100%{box-shadow:inset 0 1px 0 rgba(255,255,255,.42),0 2px 9px rgba(186,142,52,.26),0 0 15px rgba(248,222,150,.32)}'
        + '50%{box-shadow:inset 0 1px 0 rgba(255,255,255,.46),0 2px 12px rgba(186,142,52,.32),0 0 22px rgba(248,222,150,.5)}}',
      '@media (prefers-reduced-motion:no-preference){'
        + '[data-attfx-aux="true"]{animation:dshAuxBreathe 3.8s ease-in-out infinite}'
        + '[data-attfx-aux="true"]::before{animation:dshAttGlow 4.6s ease-in-out infinite}'
        + '[data-attfx-aux="true"]::after{animation:dshAttSheen 4.2s ease-in-out infinite}}',
      '@media (prefers-reduced-motion:reduce){'
        + '[data-attfx-aux="true"],[data-attfx-aux="true"]::before,[data-attfx-aux="true"]::after{animation:none!important}'
        + '[data-attfx-aux="true"]::after{opacity:0!important}'
        + '[data-attfx-aux="true"][data-send-motion="charge"]{animation:none!important}}'
    ].join('\n');

    /* ── 审批卡「拒绝」按钮：和发送按钮完全同一套动画，只把配色换成红 ── */
    var SEND_DANGER_CSS = [
      '[data-attfx][data-attfx-tone="danger"]{background:' + DANGER_PILL_GRADIENT + '!important;'
        + 'text-shadow:0 1px 2px rgba(96,16,26,.34)!important;'
        + 'box-shadow:inset 0 1px 0 rgba(255,255,255,.34),0 2px 10px rgba(200,58,72,.24),0 0 20px rgba(255,148,158,.28)!important}',
      '[data-attfx][data-attfx-tone="danger"]:hover:not(:disabled){background:' + DANGER_PILL_GRADIENT_HOVER + '!important}',
      '[data-attfx][data-attfx-tone="danger"]::before{background:radial-gradient(65% 78% at 26% 2%,'
        + 'rgba(255,214,218,.5) 0%,rgba(255,196,204,.24) 38%,rgba(255,196,204,0) 74%)}',
      '[data-attfx][data-attfx-tone="danger"] svg{filter:drop-shadow(0 1px 1.6px rgba(96,16,26,.42))}',
      '[data-attfx][data-attfx-tone="danger"][data-send-motion="charge"]{box-shadow:'
        + 'inset 0 1px 0 rgba(255,255,255,.38),0 2px 12px rgba(200,58,72,.32),0 0 22px rgba(255,150,160,.52)!important}',
      '@keyframes dshAttBreatheDanger{0%,100%{box-shadow:inset 0 1px 0 rgba(255,255,255,.34),'
        + '0 2px 10px rgba(200,58,72,.22),0 0 16px rgba(255,150,160,.24)}'
        + '50%{box-shadow:inset 0 1px 0 rgba(255,255,255,.40),0 2px 14px rgba(200,58,72,.30),'
        + '0 0 24px rgba(255,164,172,.42)}}',
      '@media (prefers-reduced-motion:no-preference){'
        + '[data-attfx][data-attfx-tone="danger"]{animation:dshAttBreatheDanger 3.8s ease-in-out infinite}}',
      /* 蓄力：红色版也必须抖起来（呼吸动画在上面，同特异度、更靠后，会把
         dshAttShake 顶掉 → 表现成「只变大不震」）。这里用更高特异度顶回去。 */
      '@media (prefers-reduced-motion:no-preference){'
        + '[data-attfx][data-attfx-tone="danger"][data-send-motion="charge"]{'
        + 'animation:dshAttShake .145s linear infinite;'
        + 'scale:var(--dsh-att-scale,1);'
        + 'box-shadow:inset 0 1px 0 rgba(255,255,255,.38),0 2px 12px rgba(200,58,72,.32),'
        + '0 0 22px rgba(255,150,160,.52)!important}}',
      '@media (prefers-reduced-motion:reduce){'
        + '[data-attfx][data-attfx-tone="danger"]{animation:none!important}}',
      /* 碎片 / 封口块：几何与时长不变，只换渐变 */
      '.dsh-att-fx__boom--danger .dsh-att-fx__shard,'
        + '.dsh-att-fx__boom--danger .dsh-att-fx__seal{background:' + DANGER_PILL_GRADIENT + '!important}'
    ].join('\n');

    /** 长按多久算「炸开」；低于它的松手就是一次普通发送。 */
    var SEND_LONG_PRESS_MS = 550;
    /** 「点按」窗口：按住超过它就不再算点按 —— 只放动画，不发送、不打开命令菜单。 */
    var SEND_TAP_MS = 140;
    /* 按下后先静默这么久再开始蓄力动画：点按窗口的前 100ms 内不放大、不抖动。 */
    var SEND_CHARGE_DELAY_MS = 100;
    /** 按住超窗口后吞 click 的兜底：松手那次 click 紧跟着来，800ms 足够。 */
    var HOLD_SWALLOW_MS = 800;
    /** 炸开后吞 click 的兜底时长：正常 click 紧跟着 pointerup。守卫本身只会
     *  吞「落在按钮上」的那一次 click，页面别处的点击会立刻摘钩；这里再压到
     *  1.2s，避免意外残留时长时间影响其它点击。 */
    var SEND_SWALLOW_MS = 1200;

    /** 发送按钮的判定：<button> 且 class 里有 `xxx_primary` 这种尾巴。 */
    function isSendPrimary(node) {
      if (!node || node.tagName !== 'BUTTON' || !node.className) return false;
      var tokens = String(node.className).split(/\s+/);
      for (var i = 0; i < tokens.length; i += 1) {
        if (/_primary$/.test(tokens[i])) return true;
      }
      return false;
    }

    /** 往上最多 8 层找编辑器容器；撞到 body/html 就当不在 composer 里。 */
    function insideComposer(button, docRef, maxDepth) {
      var doc = docRef || (typeof document !== 'undefined' ? document : null);
      var body = doc ? doc.body : null;
      var root = doc ? doc.documentElement : null;
      var limit = typeof maxDepth === 'number' && maxDepth > 0 ? maxDepth : 8;
      var node = button && button.parentElement;
      for (var depth = 0; depth < limit && node; depth += 1) {
        if (node === body || node === root) return false;
        /* 宿主自己的输入区容器：比「往上找编辑器」更稳（编辑器可能被 portal 挪走） */
        if (typeof node.matches === 'function'
          && node.matches('[data-composer-card],[data-composer-seat],[data-composer]')) return true;
        if (typeof node.querySelector === 'function'
          && node.querySelector('[contenteditable="true"], [contenteditable=""], textarea, [role="textbox"]')) return true;
        node = node.parentElement;
      }
      return false;
    }

    /**
     * 按钮现在是不是「真能发送」：仍在 composer 里、class 还是 `_primary`
     * （停止/暂停态会换掉这个 class）、没有 disabled / aria-disabled。
     */
    function sendInteractive(button, docRef) {
      if (!button || !isSendPrimary(button)) return false;
      if (button.disabled === true) return false;
      if (button.getAttribute && button.getAttribute('aria-disabled') === 'true') return false;
      return insideComposer(button, docRef);
    }

    /**
     * 审批卡（`[data-approval-key]`）里的按钮：允许一次 / 拒绝。
     * 它们不在 composer 里，所以 sendInteractive() 永远 false —— 之前正是这个原因
     * 让「允许一次」丢了特效。
     */
    function insideApproval(button) {
      if (!button || typeof button.closest !== 'function') return false;
      try { return button.closest('[data-approval-key]') !== null; } catch (error) { return false; }
    }

    /** 否定类文案：拒绝 / 取消 / deny / reject…（允许类先排除，避免误判）。 */
    function isRejectButton(button) {
      if (!button || typeof button.getAttribute !== 'function') return false;
      var text = '';
      try {
        text = String(button.getAttribute('aria-label') || button.textContent || '').trim();
      } catch (error) { text = ''; }
      if (!text) return false;
      if (/(允许|同意|批准|allow|approve|accept)/i.test(text)) return false;
      return /^(拒绝|否定|取消|deny|reject|decline|cancel|拒否|キャンセル)/i.test(text);
    }

    /**
     * 这颗按钮该不该做特效、用哪套配色：
     *   'send'   composer 里的发送按钮（蓝）
     *   'allow'  审批卡的允许按钮（蓝，和发送同款）
     *   'danger' 审批卡的拒绝按钮（红，同一套动画）
     *   null     别的按钮
     */
    function effectTone(button, docRef) {
      if (!button) return null;
      if (button.disabled === true) return null;
      if (insideApproval(button)) {
        if (button.getAttribute && button.getAttribute('aria-disabled') === 'true') return null;
        if (isRejectButton(button)) return 'danger';
        if (isSendPrimary(button)) return 'allow';
        return null;
      }
      return sendInteractive(button, docRef) ? 'send' : null;
    }

    /** 停止 / 暂停类按钮的标签（中英日）：这些按钮绝不做长按特效。 */
    var STOP_LABEL = /(停止|暂停|中止|中断|取消|stop|halt|cancel|abort|stopp|中止)/i;

    function sendStopLike(button) {
      if (!button || typeof button.getAttribute !== 'function') return false;
      var label = '';
      try {
        label = String(button.getAttribute('aria-label') || button.getAttribute('title') || '');
      } catch (error) { label = ''; }
      if (STOP_LABEL.test(label)) return true;
      var text = '';
      try { text = String(button.textContent || '').slice(0, 24); } catch (error) { text = ''; }
      return STOP_LABEL.test(text);
    }

    /**
     * 找出要上特效的发送按钮：只认 composer 里的 primary；同一条工具行里
     * 可能同时有「停止」和「发送」，运行时 stop 先渲染、send 后渲染，所以
     * 每个父节点只取最后一个。
     */
    function pickSendButtons(doc) {
      if (!doc || typeof doc.querySelectorAll !== 'function') return [];
      /* 优先在 composer 容器里找：流式输出时 160ms 一次的全文档扫描会白扫设置页
         与侧栏里的其它 primary 按钮。找不到容器时退回全文档（测试桩没有 querySelector）。 */
      var scope = doc;
      try {
        if (typeof doc.querySelector === 'function') {
          scope = doc.querySelector('[data-composer-card]')
            || doc.querySelector('[data-composer-seat]')
            || doc;
        }
      } catch (error) { scope = doc; }
      var found;
      try {
        found = Array.prototype.slice.call(scope.querySelectorAll('[class*="_primary"]'));
      } catch (error) {
        return [];
      }
      var groups = [];
      for (var i = 0; i < found.length; i += 1) {
        var node = found[i];
        if (!isSendPrimary(node) || !insideComposer(node, doc)) continue;
        var parent = node.parentElement || null;
        var seat = null;
        for (var j = 0; j < groups.length; j += 1) {
          if (groups[j].parent === parent) { seat = groups[j]; break; }
        }
        if (!seat) {
          seat = { parent: parent, last: node };
          groups.push(seat);
        }
        seat.last = node;
      }
      return groups.map(function (group) { return group.last; });
    }

    /**
     * 松手时该干什么（纯函数，方便离线测试）：
     *   'send'    点按（< SEND_TAP_MS）/ 不可动效（reduced-motion）：交给宿主正常动作；
     *   'hold'    按住超过点按窗口但还没到炸开：只放动画，松手不发送、不打开菜单；
     *   'explode' 按住到 SEND_LONG_PRESS_MS：炸开，本次不发；
     *   'cancel'  按钮不可交互：我们不参与，什么也不做。
     */
    function sendPressDecision(durationMs, options) {
      var opts = options || {};
      var elapsed = Number(durationMs);
      if (!isFinite(elapsed) || elapsed < 0) elapsed = 0;
      if (opts.interactive !== true) return 'cancel';
      if (opts.reducedMotion === true) return 'send';
      if (elapsed >= SEND_LONG_PRESS_MS) return 'explode';
      /* 只认点按：长按一旦触发了抖动动画，松手就只收动画，不触发任何响应。 */
      return elapsed >= SEND_TAP_MS ? 'hold' : 'send';
    }

    /**
     * 单个发送按钮的长按状态机。所有依赖都可注入（时钟 / 定时器 / rAF / document），
     * 所以离线测试可以精确推进「按下去 → 到点炸 → 松手」的时序。
     *
     * 返回：press / release / cancel / isCharging / isExploded / markBurstDone / dispose。
     */
    function sendPressController(button, options) {
      var opts = options || {};
      var docRef = opts.document || (typeof document !== 'undefined' ? document : null);
      var clock = typeof opts.now === 'function' ? opts.now : clockNow;
      var setTimer = typeof opts.setTimeout === 'function' ? opts.setTimeout : setTimeout;
      var clearTimer = typeof opts.clearTimeout === 'function' ? opts.clearTimeout : clearTimeout;
      var request = typeof opts.requestFrame === 'function' ? opts.requestFrame : requestFrame;
      var cancel = typeof opts.cancelFrame === 'function' ? opts.cancelFrame : cancelFrame;
      /* reducedMotion 可以传布尔（离线测试）或 getter（运行时实时读取系统偏好，
         用户在设置里改完立刻生效，不用重启插件）。 */
      var reducedOption = opts.reducedMotion;
      function prefersReduced() {
        return typeof reducedOption === 'function' ? reducedOption() === true : reducedOption === true;
      }
      var explode = typeof opts.onExplode === 'function' ? opts.onExplode : function () { /* 无动画 */ };

      var down = false;
      var exploded = false;
      /* 最近一次炸开结束的时刻：按住超过爆开动画才松手时，那次 click 仍要吞掉，
         否则「长按玩动画 → 松手」会把消息发出去。 */
      var lastBurstAt = null;
      var startAt = 0;
      var timer = null;
      var chargeTimer = null;
      var frame = null;
      var swallow = null;
      var guarded = false;

      function setAttr(name, value) {
        if (button && button.setAttribute) button.setAttribute(name, value);
      }

      function dropAttr(name) {
        if (button && button.removeAttribute) button.removeAttribute(name);
      }

      function resetScale() {
        if (button && button.style && typeof button.style.removeProperty === 'function') {
          button.style.removeProperty('--dsh-att-scale');
        }
      }

      function stopFrames() {
        if (chargeTimer !== null) { clearTimer(chargeTimer); chargeTimer = null; }
        if (timer !== null) { clearTimer(timer); timer = null; }
        if (frame !== null) { cancel(frame); frame = null; }
        down = false;
      }

      /**
       * 宿主重渲染把按钮换成新节点（React 重挂载很常见）：状态机整体迁过去，
       * 长按不中断、炸开的隐藏标记也跟着新节点走，否则会在老节点上白炸一场。
       */
      function adoptNode(next) {
        if (!next || next === button) return;
        var wasExploded = exploded;
        var wasCharging = down;
        if (button && button.removeAttribute) button.removeAttribute('data-send-burst');
        button = next;
        if (wasExploded && button.setAttribute) button.setAttribute('data-send-burst', 'true');
        if (wasCharging && button.setAttribute) button.setAttribute('data-send-motion', 'charge');
      }

      /** 老节点已从文档里摘掉时，把目标换成当前还活着的发送按钮。 */
      function adoptLive() {
        if (!button || button.isConnected !== false) return null;
        var live = null;
        try {
          var picks = pickSendButtons(docRef);
          if (picks && picks.length) live = picks[picks.length - 1];
        } catch (error) { live = null; }
        if (live) { adoptNode(live); return button; }
        return null;
      }

      function resolveLive() {
        adoptLive();
      }

      /** 清掉蓄力：定时器 + rAF + 抖动标记。不动炸开后的 click 吞没器。 */
      function cancelCharge() {
        stopFrames();
        dropAttr('data-send-motion');
        resetScale();
      }

      function progress() {
        frame = null;
        if (!down) return;
        var amount = (clock() - startAt) / SEND_LONG_PRESS_MS;
        if (amount < 0) amount = 0;
        if (amount > 1) amount = 1;
        if (clock() - startAt >= SEND_CHARGE_DELAY_MS
          && button && button.style && typeof button.style.setProperty === 'function') {
          button.style.setProperty('--dsh-att-scale', String(Math.round((1 + amount * 0.06) * 1000) / 1000));
        }
        if (amount < 1) frame = request(progress);
      }

      /**
       * 炸开后吞掉紧随其后的那一次 click（capture 阶段，一次性）：
       * 否则长按照样会把消息发出去。兜底定时器只防「click 没来」时监听器常驻。
       */
      function swallowNextClick(timeoutMs) {
        if (!docRef || typeof docRef.addEventListener !== 'function') return;
        var spent = false;
        var timeout = null;
        var unhook = function () {
          if (spent) return;
          spent = true;
          guarded = false;
          if (timeout !== null) { clearTimer(timeout); timeout = null; }
          if (typeof docRef.removeEventListener === 'function') {
            try { docRef.removeEventListener('click', handler, true); } catch (error) { /* 忽略 */ }
          }
          if (swallow === unhook) swallow = null;
        };
        var handler = function (event) {
          /* 只吞落在当前按钮上的那一次 click。守卫没被那次 click 消费掉时
             （松手在窗口外、触屏被系统取消），页面别处的点击必须照常放行。 */
          var target = event && event.target;
          var mine = !button
            || !target
            || target === button
            || (typeof button.contains === 'function' && button.contains(target));
          if (!mine) { unhook(); return; }
          if (event) {
            if (typeof event.preventDefault === 'function') event.preventDefault();
            if (typeof event.stopPropagation === 'function') event.stopPropagation();
            if (typeof event.stopImmediatePropagation === 'function') event.stopImmediatePropagation();
          }
          unhook();
        };
        try {
          docRef.addEventListener('click', handler, true);
        } catch (error) {
          return;
        }
        swallow = unhook;
        guarded = true;
        /* timeoutMs === 0：不留兜底定时器。滑走路径不该留下任何 pending timer
           （守卫靠「任意一次 click 都摘钩」自愈，下一次按下也会先摘掉）。 */
        if (typeof timeoutMs !== 'number' || timeoutMs !== 0) {
          timeout = setTimer(unhook, typeof timeoutMs === 'number' && timeoutMs > 0 ? timeoutMs : SEND_SWALLOW_MS);
        }
      }

      /** 确保「吞掉后续 click」的守卫还在（长按飞散完才松手时会重新挂上）。 */
      function armGuard() {
        if (guarded) return;
        swallowNextClick();
      }

      /** 滑走专用：装一次性吞点守卫，但不留兜底定时器（不留 pending timer）。 */
      function armGuardQuiet() {
        if (guarded) return;
        swallowNextClick(0);
      }

      /** 到点（或松手时发现已超时）：确认还能发送，然后炸开，本次绝不发出。 */
      function fire() {
        if (timer !== null) { clearTimer(timer); timer = null; }
        if (!down || exploded) return;
        resolveLive();
        if (effectTone(button, docRef) === null) { cancelCharge(); return; }
        down = false;
        exploded = true;
        if (frame !== null) { cancel(frame); frame = null; }
        dropAttr('data-send-motion');
        resetScale();
        /* 长按=只放动画：藏起真实按钮并吞掉松手那次 click（停不停由短按决定） */
        setAttr('data-send-burst', 'true');
        armGuard();
        try {
          explode(button);
        } catch (error) {
          /* 炸开失败也必须把真实按钮放回来，不能留个隐形按钮 */
          exploded = false;
          dropAttr('data-send-burst');
          if (swallow) swallow();
        }
      }

      return {
        press: function () {
          if (down) return false;
          /* 上一次炸开后如果 click 一直没来，守卫可能还挂着：新手势开始前摘掉，
             否则会把这一次的正常发送也吞了。 */
          if (swallow) swallow();
          exploded = false;
          if (effectTone(button, docRef) === null) return false;
          if (prefersReduced()) return false;
          down = true;
          startAt = clock();
          /* 前 100ms 不挂 charge：CSS 里那套放大 + 抖动从 attr 出现才启动。 */
          chargeTimer = setTimer(function () {
            chargeTimer = null;
            if (!down || exploded) return;
            setAttr('data-send-motion', 'charge');
            if (button && button.style && typeof button.style.setProperty === 'function') {
              button.style.setProperty('--dsh-att-scale', '1');
            }
          }, SEND_CHARGE_DELAY_MS);
          timer = setTimer(fire, SEND_LONG_PRESS_MS);
          frame = request(progress);
          return true;
        },
        release: function () {
          /* 只有「本次按下真的炸开了」才需要补挂守卫。
             旧写法在 exploded 残留下，任何一次多余的 pointerup（右键抬起、
             第二根手指）都会重新武装 4s 的全局吞点。 */
          if (exploded) {
            armGuard();
            return 'explode';
          }
          if (!down) {
            /* 爆开动画已经结束、但手指还按着（随后才松手）：这次 click 也要吞。
               不设时间窗 —— 按住动画看完再松手，松手那一下依然来自这次长按。 */
            if (lastBurstAt !== null) {
              lastBurstAt = null;
              armGuardQuiet();
              return 'explode';
            }
            return 'cancel';
          }
          var duration = clock() - startAt;
          var decision = sendPressDecision(duration, {
            interactive: effectTone(button, docRef) !== null,
            reducedMotion: prefersReduced()
          });
          if (decision === 'explode') {
            fire();
            return exploded ? 'explode' : 'cancel';
          }
          if (decision === 'hold') {
            /* 长按已触发抖动：松手只收动画，并吞掉那次 click
               （发送 / 打开命令菜单 / 停止生成都不许发生 —— 全按钮一致）。 */
            cancelCharge();
            swallowNextClick(HOLD_SWALLOW_MS);
            return 'hold';
          }
          cancelCharge();
          return decision;
        },
        cancel: function (swallowIt) {
          /* 炸开动画一旦开始，就不再受 leave / blur / 捕获丢失影响：
             否则动画会中途消失、真按钮提前露出来（暂停按钮长按最容易撞上）。 */
          if (exploded) return;
          /* pointer capture 会把松手那次 click 仍然投给这颗按钮。
             移出判定区（leave/move）= 用户明确「滑走了」，不管按了多久都要吞；
             其它取消（pointercancel / 失焦）不会有 click，就不挂守卫。 */
          cancelCharge();
          if (swallowIt === true) armGuardQuiet();
        },
        adopt: adoptNode,
        adoptLive: adoptLive,
        node: function () { return button; },
        isCharging: function () { return down; },
        isExploded: function () { return exploded; },
        /** 碎片归位 / 特效释放：恢复真实按钮，允许下一次长按。 */
        markBurstDone: function () {
          down = false;
          /* 不复位 exploded 的话，炸开结束后一次多余的 pointerup 会重新
             武装吞点（表现为「过一会儿点哪都没反应」）。 */
          exploded = false;
          lastBurstAt = clock();
          dropAttr('data-send-burst');
        },
        dispose: function () {
          cancelCharge();
          exploded = false;
          dropAttr('data-send-burst');
          if (swallow) swallow();
        }
      };
    }

    /**
     * 长按判定区：按下时的按钮 rect 外扩一圈容差。
     *
     * 为什么要容差：蓄力时按钮会缩放 + 平移抖动（transform），指针原地不动，
     * 按钮自己挪出指针下方就会触发 pointerleave。按死区太紧的话长按会
     * 「抖一下就没反应」，得重新按一次。这里改成：
     *   1) 按下就 setPointerCapture —— 捕获期间浏览器不会给按钮发 leave/out，
     *      抖动再怎么动都不会误取消；
     *   2) 取消只认「指针真的离开按下点外扩 28px 的区域」，用坐标判断，
     *      不用元素命中，避免抖动/重渲染造成的误判。
     */
    function pressZone(rect, tolerance) {
      if (!rect) return null;
      var pad = isFinite(tolerance) ? Math.max(0, Number(tolerance)) : 0;
      var left = Number(rect.left);
      var top = Number(rect.top);
      var right = Number(rect.right);
      var bottom = Number(rect.bottom);
      if (!isFinite(left) || !isFinite(top) || !isFinite(right) || !isFinite(bottom)) return null;
      return { left: left - pad, top: top - pad, right: right + pad, bottom: bottom + pad };
    }

    function zoneHas(zone, x, y) {
      if (!zone) return false;
      var px = Number(x);
      var py = Number(y);
      if (!isFinite(px) || !isFinite(py)) return false;
      return px >= zone.left && px <= zone.right && py >= zone.top && py <= zone.bottom;
    }

    /**
     * 把状态机挂到按钮事件上：指针捕获 + 判定区，指针真的移开才取消蓄力；
     * pointercancel / 捕获丢失 / 失焦一律取消（旧实现只等 pointerup，
     * 鼠标移开松手会永远在抖）。
     */
    function bindSendButtonHandlers(button, controller, options) {
      var opts = options || {};
      var win = opts.window || (typeof window !== 'undefined' ? window : null);
      var records = [];

      function on(target, type, fn, capture) {
        if (!target || typeof target.addEventListener !== 'function') return;
        try {
          target.addEventListener(type, fn, capture === true);
          records.push([target, type, fn, capture === true]);
        } catch (error) { /* 忽略 */ }
      }

      /* 判定区容差：按钮自己对指针抖动 / 缩放平移的容忍范围（px）。 */
      var PRESS_TOLERANCE = 28;
      var activePointer = undefined;
      var activeZone = null;

      function tracked(event) {
        return !!(event && activePointer !== undefined && event.pointerId === activePointer);
      }

      /** 指针是否还在「按下点 + 容差」的判定区里（拿不到坐标就当不在）。 */
      function stillInside(event) {
        /* 量不到判定区（拿不到 rect / 事件没有坐标）时按「不在」处理：
           宁可取消长按，也不要留一个震不停的按钮。 */
        if (!activeZone) return false;
        return zoneHas(activeZone, event && event.clientX, event && event.clientY);
      }

      var press = function (event) {
        if (event && typeof event.button === 'number' && event.button !== 0) return;
        if (!controller.press()) return;
        activePointer = event && event.pointerId !== undefined ? event.pointerId : undefined;
        var box = null;
        try {
          box = button && typeof button.getBoundingClientRect === 'function'
            ? button.getBoundingClientRect()
            : null;
        } catch (error) { box = null; }
        activeZone = pressZone(box, PRESS_TOLERANCE);
        /* 捕获后抖动/重渲染都不会再给按钮发 leave/out：长按不再被自己抖掉 */
        if (activePointer !== undefined && button && typeof button.setPointerCapture === 'function') {
          try { button.setPointerCapture(activePointer); } catch (error) { /* 忽略 */ }
        }
      };
      var release = function (event) {
        /* 只有按下它的那根指针才能结算这次按压：否则第二根手指抬起会把
           第一根的长按当成短按放行（消息就发出去了）。 */
        if (activePointer !== undefined && event && event.pointerId !== undefined
          && event.pointerId !== activePointer) return;
        /* 松手时指针已经不在按钮上了（按在按钮上、滑到旁边再松开）：
           有 pointer capture，click 仍会投给按钮 → 必须按「滑走」处理，
           否则短按窗口里移开再松手也会触发发送 / 打开命令菜单。 */
        if (event && typeof event.clientX === 'number' && typeof event.clientY === 'number'
          && button && typeof button.getBoundingClientRect === 'function') {
          var rect = null;
          try { rect = button.getBoundingClientRect(); } catch (error) { rect = null; }
          if (rect && rect.width > 0 && rect.height > 0
            && (event.clientX < rect.left || event.clientX > rect.right
              || event.clientY < rect.top || event.clientY > rect.bottom)) {
            activePointer = undefined;
            activeZone = null;
            controller.cancel(true);
            return;
          }
        }
        if (activePointer !== undefined && button && typeof button.releasePointerCapture === 'function') {
          try {
            if (!event || event.pointerId === activePointer) button.releasePointerCapture(activePointer);
          } catch (error) { /* 忽略 */ }
        }
        activePointer = undefined;
        activeZone = null;
        controller.release();
      };
      var cancel = function () {
        activePointer = undefined;
        activeZone = null;
        controller.cancel();
      };
      /* 捕获丢失：如果只是宿主把按钮节点换掉了（长按还在进行），迁到新节点继续；
         真丢了指针（滑走 / 系统抢占）才取消。 */
      var lost = function () {
        activePointer = undefined;
        activeZone = null;
        var node = typeof controller.node === 'function' ? controller.node() : button;
        if (node && node.isConnected === false && controller.isCharging()
          && typeof controller.adoptLive === 'function' && controller.adoptLive()) {
          return;
        }
        controller.cancel();
      };
      /* 指针真移出判定区才取消（元素命中不算，抖动会自己撞出去）。 */
      var leave = function (event) {
        if (!controller.isCharging()) return;
        if (stillInside(event)) return;
        /* 移出判定区 = 明确滑走：松手绝不能触发发送 / 菜单，哪怕还在点按窗口内 */
        controller.cancel(true);
      };
      var out = function (event) {
        var related = event && event.relatedTarget;
        if (related && button && typeof button.contains === 'function' && button.contains(related)) return;
        leave(event);
      };
      /* 捕获期间移动：坐标出了判定区就取消，别等 leave（捕获时 leave 不触发）。 */
      var move = function (event) {
        if (!tracked(event)) return;
        if (!controller.isCharging()) return;
        if (stillInside(event)) return;
        controller.cancel(true);
      };

      on(button, 'pointerdown', press, true);
      on(button, 'pointerup', release, true);
      on(button, 'pointermove', move, true);
      on(button, 'pointerleave', leave, true);
      on(button, 'pointerout', out, true);
      on(button, 'pointercancel', cancel, true);
      on(button, 'lostpointercapture', lost, true);
      /* 宿主重渲染把按钮摘掉时浏览器会补一个 blur：同样按「换节点」处理。 */
      on(button, 'blur', lost, true);
      on(win, 'blur', cancel, false);

      return {
        detach: function () {
          for (var i = 0; i < records.length; i += 1) {
            var record = records[i];
            if (record[0] && typeof record[0].removeEventListener === 'function') {
              try { record[0].removeEventListener(record[1], record[2], record[3]); } catch (error) { /* 忽略 */ }
            }
          }
          records.length = 0;
        }
      };
    }

    /** 发送按钮的炸开：短飞一圈，再把碎片收回原位拼成按钮。 */
    /**
     * 这批 DOM 改动是不是「composer 被重建 / 有新按钮挂上来」。
     * 切换会话时宿主会整块重挂输入区：这类改动必须在首帧绘制前补装饰，
     * 否则用户会先看到宿主原样按钮、下一帧才变成我们的按钮（闪一下）。
     */
    function composerTouched(records) {
      if (!records) return false;
      var SELECTOR = '[data-composer-card],button[class*="_primary"],button[class*="_add"]';
      for (var i = 0; i < records.length; i += 1) {
        var record = records[i];
        if (!record) continue;
        var target = record.target;
        if (target && typeof target.closest === 'function'
          && target.closest('[data-composer-card]')) return true;
        var added = record.addedNodes || [];
        for (var j = 0; j < added.length; j += 1) {
          var node = added[j];
          if (!node || node.nodeType !== 1) continue;
          if (typeof node.matches === 'function' && node.matches(SELECTOR)) return true;
          if (typeof node.querySelector === 'function' && node.querySelector(SELECTOR)) return true;
        }
      }
      return false;
    }

    function installSendEffects(ctx) {
      var doc = typeof document !== 'undefined' ? document : null;
      if (!doc || !doc.head || typeof doc.createElement !== 'function') return;

      var flyMs = 700;
      var overlays = [];
      var activeBursts = [];
      var burstCovers = new Map();
      var tracked = [];

      /** 新按钮是否落在某次仍在进行的炸开动画上（同一块输入区位置）。 */
      function coveringBurst(button) {
        if (!activeBursts.length || !button || typeof button.getBoundingClientRect !== 'function') return null;
        var rect = null;
        try { rect = button.getBoundingClientRect(); } catch (error) { rect = null; }
        if (!rect || !(rect.width >= 8) || !(rect.height >= 6)) return null;
        for (var i = 0; i < activeBursts.length; i += 1) {
          var owner = activeBursts[i];
          if (!owner || owner === button || typeof owner.getBoundingClientRect !== 'function') continue;
          var other = null;
          try { other = owner.getBoundingClientRect(); } catch (error) { other = null; }
          if (!other || !(other.width >= 8)) continue;
          var overlapX = Math.min(rect.right, other.right) - Math.max(rect.left, other.left);
          var overlapY = Math.min(rect.bottom, other.bottom) - Math.max(rect.top, other.top);
          if (overlapX > rect.width * 0.5 && overlapY > rect.height * 0.5) return owner;
        }
        return null;
      }

      function paintSendShard(node, shard) {
        if (!node || !node.style || !shard) return;
        /* 碎片和按钮等大、钉在按钮 rect 上：这里只写 transform，
           位移 / 自转 / 缩放都不会把「窗口」带偏。 */
        var dx = Math.round(((Number(shard.x) || 0) - (Number(shard.homeCX) || 0)) * 100) / 100;
        var dy = Math.round(((Number(shard.y) || 0) - (Number(shard.homeCY) || 0)) * 100) / 100;
        var scale = Math.round((Number(shard.scale) || 1) * 1000) / 1000;
        var stretch = Number(shard.stretchX) || 1;
        var sx = Math.round(scale * (stretch > 0 ? stretch : 1) * 1000) / 1000;
        node.style.transform = 'translate3d(' + dx + 'px,' + dy + 'px,0)'
          + ' rotate(' + Math.round(Number(shard.rot) || 0) + 'deg) scale(' + sx + ',' + scale + ')';
        if (typeof shard.alpha === 'number') {
          node.style.opacity = String(Math.round(shard.alpha * 100) / 100);
        }
      }

      function burst(button, tone) {
        var complete = function () {
          var at = activeBursts.indexOf(button);
          if (at >= 0) activeBursts.splice(at, 1);
          /* 动画期间被我们临时藏起来的新按钮（宿主把「停止」换成「发送」的那颗）：
             动画结束再放出来，否则会同时出现「碎片在天上飞 + 真按钮已经回来了」。 */
          var covers = burstCovers.get(button);
          if (covers) {
            burstCovers.delete(button);
            for (var c = 0; c < covers.length; c += 1) {
              if (covers[c] && covers[c].removeAttribute) covers[c].removeAttribute('data-send-burst');
            }
          }
          if (button && button.__dshAttPress) button.__dshAttPress.markBurstDone();
          else if (button && button.__dshAttAuxPress) button.__dshAttAuxPress.markBurstDone();
          else if (button && button.removeAttribute) button.removeAttribute('data-send-burst');
          flushPending();
        };
        if (prefersReducedMotion()) { complete(); return; }
        var body = doc.body;
        if (!body || !button || typeof button.getBoundingClientRect !== 'function') { complete(); return; }
        var rect;
        try { rect = button.getBoundingClientRect(); } catch (error) { complete(); return; }
        if (!rect || !(rect.width >= 8) || !(rect.height >= 6)) { complete(); return; }

        /* 配色由按钮自己带：审批卡的「拒绝」是红色，其余蓝色（+ 按钮走 'aux'） */
        if (tone === undefined && button && typeof button.getAttribute === 'function') {
          var toneAttr = button.getAttribute('data-attfx-tone');
          if (toneAttr === 'danger') tone = 'danger';
        }
        var overlay = doc.createElement('div');
        overlay.className = 'dsh-att-fx__boom'
          + (tone === 'aux' ? ' dsh-att-fx__boom--aux' : '')
          + (tone === 'danger' ? ' dsh-att-fx__boom--danger' : '');
        overlay.setAttribute('aria-hidden', 'true');
        overlay.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:' + OVERLAY_Z
          + ';overflow:hidden;contain:layout style paint';

        /* 每片都是「和按钮等大的胶囊 + clip 窗口」：不叠任何矩形碎片，
           拼回去的并集就是按钮本身（不会出现长条 / 正方形中间态）。 */
        var windows = sliceSendWindows(rect, SEND_SLICE_COLS, SEND_SLICE_ROWS, SEND_SLICE_OVERLAP);
        var shards = [];
        var nodes = [];
        for (var i = 0; i < windows.length; i += 1) {
          var slice = windows[i];
          var vector = sendShardVector(rect, slice);
          var node = createSendShardNode(doc, rect, slice);
          if (!node) continue;
          overlay.appendChild(node);
          nodes.push(node);
          shards.push({
            node: node,
            homeCX: slice.homeCX,
            homeCY: slice.homeCY,
            x: slice.homeCX,
            y: slice.homeCY,
            nx: vector.dirX,
            ny: vector.dirY,
            dist: vector.dist,
            rot: 0,
            spin: vector.rot,
            scale: 1
          });
          paintSendShard(node, shards[shards.length - 1]);
        }

        /* 错帧：离中心越远越晚起飞（0~12ms）；远片也略暗，避免十几片「同时糊开」 */
        var centreDistance = function (shard) {
          var cdx = shard.homeCX - (rect.left + rect.width / 2);
          var cdy = shard.homeCY - (rect.top + rect.height / 2);
          return Math.sqrt(cdx * cdx + cdy * cdy);
        };
        var ranked = shards.slice().sort(function (a, b) { return centreDistance(a) - centreDistance(b); });
        var farthest = 0;
        for (var r0 = 0; r0 < ranked.length; r0 += 1) {
          if (centreDistance(ranked[r0]) > farthest) farthest = centreDistance(ranked[r0]);
        }
        for (var r1 = 0; r1 < ranked.length; r1 += 1) {
          var item = ranked[r1];
          item.delay = ranked.length > 1 ? (r1 / (ranked.length - 1)) * staggerSpan : 0;
          item.alpha = farthest > 0.001 ? 1 - (1 - SEND_FAR_ALPHA) * (centreDistance(item) / farthest) : 1;
        }

        body.appendChild(overlay);
        activeBursts.push(button);
        var entry = { raf: null, timers: [], overlay: overlay, nodes: nodes };
        overlays.push(entry);

        var flyDuration = SEND_FLY_MS;
        var staggerSpan = Math.min(SEND_STAGGER_MS, Math.max(0, flyDuration - 140));
        /* 碎片坐标就是视口坐标：下沿 = 视口高度 - 余量，飞出去的位移在这里折返。 */
        var viewportBottom = ((typeof window !== 'undefined' && window.innerHeight) || 0) - SEND_EDGE_MARGIN;
        var phase = 'fly';
        var phaseStart = clockNow();
        var from = null;
        var sealed = false;
        var sealNode = null;
        var finished = false;
        var guardTimer = null;
        var winRef = typeof window !== 'undefined' ? window : null;

        var finish = function () {
          if (finished) return;
          finished = true;
          if (entry.raf !== null) { cancelFrame(entry.raf); entry.raf = null; }
          if (guardTimer !== null) { clearTimeout(guardTimer); guardTimer = null; }
          if (winRef && typeof winRef.removeEventListener === 'function') {
            try { winRef.removeEventListener('resize', abort); } catch (error) { /* 忽略 */ }
          }
          var atIndex = overlays.indexOf(entry);
          if (atIndex >= 0) overlays.splice(atIndex, 1);
          /* 交接不能有缝：同一帧把真按钮放回来（它在覆盖层下面、可见但被盖住），
             再让封口块盖着它淡出 —— 视觉上是「按钮就是刚才那块」慢慢显形，
             不会出现「封口块没了、按钮还没出来」的空白间隙。 */
          if (sealNode && sealNode.style) {
            sealNode.style.transition = 'opacity ' + SEND_FADE_MS + 'ms ease-out';
            sealNode.style.opacity = '0';
          }
          if (overlay.style) {
            overlay.style.transition = 'opacity ' + SEND_FADE_MS + 'ms ease-out';
            overlay.style.opacity = '0';
          }
          complete();
          entry.timers.push(setTimeout(function () {
            if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
          }, SEND_FADE_MS + 30));
        };
        var abort = function () { finish(); };
        /* 兜底：rAF 链断掉（标签页隐藏、回调异常）时覆盖层不能永远留在
           overlays 里 —— 它是 step() 的闸门，留着整套特效都会静默失效。
           只盯窗口 resize（视口尺寸变了碎片坐标才失效）；绝不盯 scroll ——
           生成中消息区每来一个 token 都在滚动，那会让暂停按钮的动画刚起飞就被收掉。 */
        guardTimer = setTimeout(abort, flyDuration + ASSEMBLE_HOLD_MS + SEND_FADE_MS + 1400);
        if (winRef && typeof winRef.addEventListener === 'function') {
          try { winRef.addEventListener('resize', abort); } catch (error) { /* 忽略 */ }
        }

        var paintSeal = function (scale) {
          if (!sealNode || !sealNode.style) return;
          sealNode.style.transformOrigin = '50% 50%';
          sealNode.style.transform = 'scale(' + (Math.round(scale * 1000) / 1000) + ')';
        };

        var loop = function () {
          if (finished) return;
          var stamp = clockNow();
          var elapsed = stamp - phaseStart;

          if (phase === 'fly') {
            if (elapsed >= flyDuration) {
              phase = 'merge';
              phaseStart = stamp;
              from = shards.map(function (shard) {
                return { x: shard.x, y: shard.y, rot: shard.rot, scale: shard.scale };
              });
            } else {
              for (var k = 0; k < shards.length; k += 1) {
                var piece = shards[k];
                var local = Math.max(0, elapsed - (piece.delay || 0)) / Math.max(1, flyDuration - staggerSpan);
                if (local > 1) local = 1;
                var eased = 1 - Math.pow(1 - local, 2.7);
                piece.x = piece.homeCX + piece.nx * piece.dist * eased;
                piece.y = piece.homeCY + piece.ny * piece.dist * eased;
                piece.y = bounceAtEdge(piece.y, viewportBottom, SEND_BOUNCE);
                piece.rot = piece.spin * eased;
                piece.scale = 1 - 0.16 * eased;
                /* 起飞 60ms 内横向拉伸 12% 再收：像被「扯」出来 */
                var stretch = Math.max(0, 1 - Math.max(0, elapsed - (piece.delay || 0)) / SEND_STRETCH_MS);
                piece.stretchX = 1 + SEND_STRETCH * stretch;
                paintSendShard(piece.node, piece);
              }
              entry.raf = requestFrame(loop);
              return;
            }
          }

          if (phase === 'merge') {
            /* 归位用 easeIn²：先慢半拍再加速吸回，落位更有力 */
            var raw = (stamp - phaseStart) / SEND_MERGE_MS;
            if (raw > 1) raw = 1;
            if (raw < 0) raw = 0;
            var amount = raw * raw;
            for (var m = 0; m < shards.length; m += 1) {
              var shard = shards[m];
              var origin = from[m];
              shard.x = origin.x + (shard.homeCX - origin.x) * amount;
              shard.y = origin.y + (shard.homeCY - origin.y) * amount;
              shard.rot = origin.rot * (1 - amount);
              shard.scale = origin.scale + (1 - origin.scale) * amount;
              shard.stretchX = 1;
              paintSendShard(shard.node, shard);
            }
            if (amount >= 1 && !sealed) {
              /* 拼好这一帧：先挂封口块、再撤碎片。封口块就是按钮图形，
                 碎片并集也是按钮图形 —— 逐像素接上，不留缝、不闪空帧。 */
              sealed = true;
              sealNode = createSendSealNode(doc, rect);
              swapSendSeal(overlay, nodes, sealNode);
              phase = 'seal';
              phaseStart = stamp;
            }
            entry.raf = requestFrame(loop);
            return;
          }

          if (phase === 'seal') {
            /* 拼上的一下「哐」：封口块轻微过冲再收住，不是硬邦邦地停住 */
            var u2 = Math.min(1, elapsed / SEND_SEAL_MS);
            paintSeal(1 + SEND_SEAL_PULSE * Math.sin(Math.PI * u2));
            if (elapsed >= SEND_SEAL_MS) {
              paintSeal(1);
              phase = 'hold';
              phaseStart = stamp;
            }
            entry.raf = requestFrame(loop);
            return;
          }

          if (phase === 'hold') {
            /* 停顿里带一次极轻的呼吸，别像「冻住」 */
            var u3 = Math.min(1, elapsed / ASSEMBLE_HOLD_MS);
            paintSeal(1 + SEND_HOLD_BREATH * Math.sin(Math.PI * u3));
            if (elapsed >= ASSEMBLE_HOLD_MS) {
              paintSeal(1);
              finish();
              return;
            }
            entry.raf = requestFrame(loop);
          }
        };
        entry.raf = requestFrame(loop);
      }

      function decorate(button) {
        if (!button) return;
        var tone = effectTone(button, doc);
        if (tone === null) {
          /* 炸开动画进行中：宿主可能刚把按钮改成「不可交互」（停止/禁用），
             这时撤掉 data-attfx 会让隐藏规则失效、真按钮提前露出来。等动画结束再说。 */
          if (button.__dshAttPress && button.__dshAttPress.isExploded()) return;
          if (button.__dshAttPress) button.__dshAttPress.cancel();
          button.__dshAttFx = false;
          if (button.removeAttribute) {
            button.removeAttribute('data-attfx');
            button.removeAttribute('data-attfx-tone');
            button.removeAttribute('data-send-motion');
          }
          return;
        }
        if (!button.__dshAttFx) {
          button.__dshAttFx = true;
          /* 不再挂 data-send-motion="in"：那是 0.32s 的入场动画，切换会话时宿主重建
             输入区，每颗新按钮都重放一次，看起来就是「先裸按钮、再变我们的按钮」。
             样式直接落位，按钮一出现就是最终样子。 */
          if (button.setAttribute) button.setAttribute('data-attfx', '');
        }
        /* 同位置正在炸开（宿主把停止按钮换成了发送按钮）：先把新按钮藏起来，
           等那次炸开收尾再放出来，避免「动画还在飞、按钮已经出现」。 */
        var covering = coveringBurst(button);
        if (covering) {
          if (button.setAttribute) button.setAttribute('data-send-burst', 'true');
          var list = burstCovers.get(covering);
          if (!list) { list = []; burstCovers.set(covering, list); }
          if (list.indexOf(button) < 0) list.push(button);
          return;
        }
        /* 审批卡的「拒绝」换成红色同一套动画；其余（发送 / 允许）保持蓝色 */
        if (tone === 'danger') {
          if (button.setAttribute) button.setAttribute('data-attfx-tone', 'danger');
        } else if (button.removeAttribute && typeof button.getAttribute === 'function'
          && button.getAttribute('data-attfx-tone')) {
          button.removeAttribute('data-attfx-tone');
        }
        if (button.__dshAttPress) return;
        button.__dshAttPress = sendPressController(button, {
          document: doc,
        reducedMotion: prefersReducedMotion,
          onExplode: function (target) { burst(target || button); }
        });
        button.__dshAttBind = bindSendButtonHandlers(button, button.__dshAttPress);
        tracked.push(button);
      }

      /** 宿主重挂载 / 按钮变成停止态时，清掉可能残留的隐藏与蓄力状态。 */
      function reconcile() {
        /* 回收宿主已经换掉的旧按钮：不摘监听、不 dispose，它们会一直占着
           节点、控制器闭包和 window 上的 blur 监听（长会话里线性泄漏）。 */
        for (var t = tracked.length - 1; t >= 0; t -= 1) {
          var stale = tracked[t];
          if (stale && stale.isConnected === false) {
            if (stale.__dshAttBind && typeof stale.__dshAttBind.detach === 'function') {
              try { stale.__dshAttBind.detach(); } catch (error) { /* 忽略 */ }
            }
            if (stale.__dshAttPress && typeof stale.__dshAttPress.dispose === 'function') {
              try { stale.__dshAttPress.dispose(); } catch (error) { /* 忽略 */ }
            }
            stale.__dshAttBind = null;
            stale.__dshAttPress = null;
            tracked.splice(t, 1);
          }
        }
        var painted = [];
        try { painted = Array.prototype.slice.call(doc.querySelectorAll('[data-attfx]')); } catch (error) { painted = []; }
        for (var i = 0; i < painted.length; i += 1) {
          var node = painted[i];
          var tone = effectTone(node, doc);
          if (tone === null) {
            if (node.__dshAttPress) node.__dshAttPress.cancel();
            node.__dshAttFx = false;
            if (node.removeAttribute) {
              node.removeAttribute('data-attfx');
              node.removeAttribute('data-attfx-tone');
              node.removeAttribute('data-send-motion');
            }
            continue;
          }
          if (tone === 'danger') {
            if (node.setAttribute) node.setAttribute('data-attfx-tone', 'danger');
          } else if (node.removeAttribute && node.getAttribute && node.getAttribute('data-attfx-tone')) {
            node.removeAttribute('data-attfx-tone');
          }
          var bursting = activeBursts.indexOf(node) >= 0;
          if (!bursting && node.getAttribute && node.getAttribute('data-send-burst') === 'true') {
            if (node.__dshAttPress) node.__dshAttPress.markBurstDone();
            else if (node.removeAttribute) node.removeAttribute('data-send-burst');
          }
        }
      }

      var primaryNode = null;

      /**
       * 宿主重挂载后，发送按钮换成了新节点：把旧状态机（正在蓄力 / 正在炸）
       * 迁到新节点上，事件也重新挂，长按不被打断。
       */
      function adoptPrimary(live) {
        if (!live || live === primaryNode || !primaryNode) return;
        var press = primaryNode.__dshAttPress;
        if (!press || live.__dshAttPress) return;
        if (!press.isCharging() && !press.isExploded()) return;
        press.adopt(live);
        live.__dshAttPress = press;
        live.__dshAttFx = true;
        if (live.setAttribute) live.setAttribute('data-attfx', '');
        if (primaryNode.__dshAttBind) primaryNode.__dshAttBind.detach();
        live.__dshAttBind = bindSendButtonHandlers(live, press);
        tracked.push(live);
        primaryNode.__dshAttBind = null;
        primaryNode.__dshAttPress = null;
      }

      function step() {
        var buttons = pickSendButtons(doc);
        var live = buttons.length ? buttons[buttons.length - 1] : null;
        adoptPrimary(live);
        for (var i = 0; i < buttons.length; i += 1) decorate(buttons[i]);
        /* 审批卡不在 composer 里：单独扫一遍（允许一次 / 拒绝） */
        var approvals = [];
        try { approvals = Array.prototype.slice.call(doc.querySelectorAll('[data-approval-key] button')); } catch (error) { approvals = []; }
        for (var a = 0; a < approvals.length; a += 1) decorate(approvals[a]);
        if (live) primaryNode = live;
        reconcile();
      }

      /* 流式输出时宿主每帧都会改 DOM：每次改动都同步跑 step() 会抢走动画的帧预算，
         长按抖动 / 炸开就会「偶尔卡」。改成 160ms 尾随合并；动画进行中直接跳过，
         等它结束再补一次，避免和 rAF 动画抢同一帧的主线程时间。 */
      var queued = false;
      var pending = false;
      function runStep() {
        queued = false;
        pending = false;
        if (overlays.length > 0) { pending = true; return; }
        step();
      }
      function schedule() {
        if (queued) return;
        queued = true;
        setTimeout(runStep, 160);
      }
      function flushPending() {
        if (!pending || queued) return;
        if (overlays.length > 0) return;
        queued = true;
        setTimeout(runStep, 0);
      }

      ctx.effect(function () {
        step();
        var observer = null;
        if (typeof MutationObserver === 'function' && doc.body) {
          observer = new MutationObserver(function (records) {
            for (var i = 0; i < (records ? records.length : 0); i += 1) {
              var target = records[i] && records[i].target;
              /* 自己炸开层的增删不算宿主结构变化：跳过这一条，别丢整批 */
              if (target && typeof target.closest === 'function'
                && target.closest('.dsh-att-fx__boom')) continue;
            }
            if (composerTouched(records)) {
              /* 同步跑：MutationObserver 回调是微任务，改完属性仍在同一帧内，
                 首帧就是「我们的按钮」，不会出现裸按钮的一帧。 */
              if (overlays.length === 0) runStep();
              schedule();
              return;
            }
            schedule();
          });
          /* 也要看属性：发送↔停止很可能只是同一个节点换 class，
              只听 childList 的话它会一直挂着旧状态。style 不监听（我们自己每帧在写）。 */
          observer.observe(doc.body, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ['class', 'disabled', 'aria-disabled', 'aria-label', 'data-state']
          });
        }
        return function () {
          if (observer) observer.disconnect();
          overlays.forEach(function (entry) {
            if (entry.raf !== null) cancelFrame(entry.raf);
            entry.timers.forEach(function (id) { clearTimeout(id); });
            if (entry.overlay && entry.overlay.parentNode) {
              entry.overlay.parentNode.removeChild(entry.overlay);
            }
          });
          overlays.length = 0;
          activeBursts.length = 0;
          for (var i = 0; i < tracked.length; i += 1) {
            var node = tracked[i];
            if (node.__dshAttBind && typeof node.__dshAttBind.detach === 'function') node.__dshAttBind.detach();
            if (node.__dshAttPress && typeof node.__dshAttPress.dispose === 'function') node.__dshAttPress.dispose();
            node.__dshAttFx = false;
            node.__dshAttBind = null;
            node.__dshAttPress = null;
            if (node.removeAttribute) {
              node.removeAttribute('data-attfx');
              node.removeAttribute('data-send-motion');
              node.removeAttribute('data-send-burst');
            }
          }
          tracked.length = 0;
        };
      }, 'agent-team-toggle: send fx');

      /* 给「添加文件或调用指令」按钮复用同一套炸开动画。 */
      return { burst: burst };
    }

    /* ── 添加文件 / 调用指令按钮（+）：同款特效 ─────────────────────────── */

    /** + 按钮 = composer 里 `aria-haspopup="listbox"` 的那颗（内含 IconPlus 图标）。 */
    /** 是不是 + 按钮（添加文件/调用指令）：认 CSS Modules 的 `_add` 尾巴。 */
    function auxClassIsAdd(node) {
      var tokens = String((node && node.className) || '').split(/\s+/);
      for (var i = 0; i < tokens.length; i += 1) {
        if (/_add$/.test(tokens[i]) || tokens[i] === 'add') return true;
      }
      return false;
    }

    /** 兜底：宿主换了 class hash / 改了结构时，用无障碍名认（中文/英文）。 */
    function auxLabelIsAdd(node) {
      if (!node || typeof node.getAttribute !== 'function') return false;
      var label = '';
      try {
        label = String(node.getAttribute('aria-label') || node.getAttribute('title') || '');
      } catch (error) { label = ''; }
      return /(添加|调用指令|附件|添加文件|上传|attach|add file|add attachment|commands)/i.test(label);
    }

    function pickAuxButtons(doc) {
      if (!doc || typeof doc.querySelectorAll !== 'function') return [];
      var query = function (selector) {
        try { return Array.prototype.slice.call(doc.querySelectorAll(selector)); } catch (error) { return []; }
      };
      /* 宿主升级会改 class hash 甚至容器属性，所以按「越具体越先试」的顺序找；
         全都找不到就留空（fail-open，绝不乱给别的按钮上色）。 */
      var found = query('[data-composer-card] button[aria-haspopup="listbox"]');
      if (!found.length) found = query('[data-composer-card] button[class*="_add"]');
      if (!found.length) found = query('button[aria-haspopup="listbox"][class*="_add"]');
      if (!found.length) found = query('[data-composer-card] button');

      var picked = [];
      for (var i = 0; i < found.length; i += 1) {
        var node = found[i];
        if (!node || node.isConnected === false) continue;
        if (node.disabled === true) continue;
        if (node.getAttribute && node.getAttribute('aria-disabled') === 'true') continue;
        /* 模型菜单按钮也是 listbox：优先认 `_add` 尾巴，其次认无障碍名，两样都没有就跳过。 */
        if (!auxClassIsAdd(node) && !auxLabelIsAdd(node)) continue;
        /* 只认 composer 里的那颗；宿主 DOM 变深时最多看 12 层。 */
        if (!insideComposer(node, doc, 12)) continue;
        if (picked.indexOf(node) < 0) picked.push(node);
      }
      if (picked.length) return picked;
      /* 最后一道：整页找 class 带 _add 的按钮（容器属性全变了也能认出来）。 */
      var loose = query('button[class*="_add"]');
      for (var k = 0; k < loose.length; k += 1) {
        var item = loose[k];
        if (!item || item.disabled === true) continue;
        if (insideComposer(item, doc) && picked.indexOf(item) < 0) picked.push(item);
      }
      return picked;
    }

    /** + 按钮长按多久算「炸开」；低于它的松手照常打开命令菜单。 */
    var AUX_CHARGE_DELAY_MS = 200; /* 点按窗口：超过它松手才吞 click（旋转本身按下即开始） */

    /* 炸开的扇形角度表：不等宽，拼起来正好 360°（比平均分更「碎」）。 */
    var AUX_SECTORS = [42, 52, 36, 56, 40, 48, 38, 48];

    /** 拼合目标圆：直径取按钮的短边，圆心与按钮重合。 */
    function auxDiscRect(rect) {
      var box = rect || {};
      var w = Number(box.width) || 0;
      var h = Number(box.height) || 0;
      var size = Math.max(10, Math.round(Math.min(w, h)));
      var left = (Number(box.left) || 0) + (w - size) / 2;
      var top = (Number(box.top) || 0) + (h - size) / 2;
      return {
        left: Math.round(left * 100) / 100,
        top: Math.round(top * 100) / 100,
        width: size,
        height: size,
        size: size,
        cx: left + size / 2,
        cy: top + size / 2
      };
    }

    /** 把角度表换成扇形的 clip-path 多边形（百分比坐标，圆心即 50%。）。 */
    function auxSectorPolygons(spans, steps) {
      var list = spans && spans.length ? spans : AUX_SECTORS;
      var resolution = steps && steps > 0 ? steps : 6;
      var total = 0;
      var k;
      for (k = 0; k < list.length; k += 1) total += Number(list[k]) || 0;
      if (!(total > 0)) return [];
      var out = [];
      var cursor = -90;
      for (k = 0; k < list.length; k += 1) {
        var start = cursor;
        var span = ((Number(list[k]) || 0) / total) * 360;
        var points = ['50% 50%'];
        for (var step = 0; step <= resolution; step += 1) {
          var angle = cursor + (span * step) / resolution;
          var rad = (angle * Math.PI) / 180;
          var x = 50 + Math.cos(rad) * 50;
          var y = 50 + Math.sin(rad) * 50;
          points.push((Math.round(x * 100) / 100) + '% ' + (Math.round(y * 100) / 100) + '%');
        }
        cursor += span;
        out.push({
          from: start,
          span: span,
          mid: start + span / 2,
          clip: 'polygon(' + points.join(',') + ')'
        });
      }
      return out;
    }

    /** 飞出去的扇形：每片从圆心方向放射 + 自转，形状上互不重叠、合起来是整圆。 */
    function auxSectorVector(sector, index) {
      var mid = ((sector && sector.mid) || 0) * Math.PI / 180;
      var ring = index % 3;
      return {
        dirX: Math.cos(mid),
        dirY: Math.sin(mid),
        dist: 96 + ring * 38,
        rot: (index % 2 === 0 ? 1 : -1) * (70 + (index % 3) * 26)
      };
    }

    /**
     * + 按钮的长按状态机。接口与 sendPressController 对齐（bindSendButtonHandlers
     * 通用）：press / release / cancel / node / adopt / adoptLive / isCharging /
     * isExploded / markBurstDone / dispose。
     */
    function auxPressController(button, options) {
      var opts = options || {};
      var docRef = opts.document || (typeof document !== 'undefined' ? document : null);
      var clock = typeof opts.now === 'function' ? opts.now : clockNow;
      var setTimer = typeof opts.setTimeout === 'function' ? opts.setTimeout : setTimeout;
      var clearTimer = typeof opts.clearTimeout === 'function' ? opts.clearTimeout : clearTimeout;
      var explode = typeof opts.onExplode === 'function' ? opts.onExplode : function () { /* 无动画 */ };

      var down = false;
      var exploded = false;
      var startAt = 0;
      var burstTimer = null;
      var chargeTimer = null;
      var pressSeq = 0;
      var swallow = null;

      function setAttr(name, value) {
        if (button && button.setAttribute) button.setAttribute(name, value);
      }

      function dropAttr(name) {
        if (button && button.removeAttribute) button.removeAttribute(name);
      }

      function clearTimers() {
        if (chargeTimer !== null) { clearTimer(chargeTimer); chargeTimer = null; }
        if (burstTimer !== null) { clearTimer(burstTimer); burstTimer = null; }
      }

      function clearSwallow() {
        if (!swallow) return;
        if (swallow.target && typeof swallow.target.removeEventListener === 'function') {
          try { swallow.target.removeEventListener('click', swallow.handler, true); } catch (error) { /* 忽略 */ }
          if (swallow.upHandler) {
            try { swallow.target.removeEventListener('pointerup', swallow.upHandler, true); } catch (error) { /* 忽略 */ }
          }
        }
        if (swallow.timer !== null) clearTimer(swallow.timer);
        if (swallow.upTimer !== null) clearTimer(swallow.upTimer);
        swallow = null;
      }

      function settle() {
        dropAttr('data-send-motion');
        dropAttr('data-send-burst');
      }

      /** 长按炸开后吞掉紧接着的那次 click：+ 按钮不能顺带把命令菜单打开。 */
    function armSwallow(quiet) {
        clearSwallow();
        var handler = function (event) {
          /* 只吞落在 + 按钮上的那一次 click；页面别处的点击立刻摘钩放行 */
          var target = event && event.target;
          var mine = !button
            || !target
            || target === button
            || (typeof button.contains === 'function' && button.contains(target));
          if (!mine) { clearSwallow(); return; }
          try {
            if (event) {
              event.stopPropagation();
              if (typeof event.stopImmediatePropagation === 'function') event.stopImmediatePropagation();
              event.preventDefault();
            }
          } catch (error) { /* 忽略 */ }
          /* 只收吞点击的钩子：绝对不要动 exploded —— 真按钮的显隐归 burst 末尾的 complete()，
             一旦在这里把它改回 false，自愈逻辑会把 data-send-burst 摘掉，按钮就在半空露面。 */
          clearSwallow();
        };
        /* 挂 document 的 capture 阶段：React 的 onClick 挂在根容器上，
           在 document capture 里 stopImmediatePropagation 一定先于它执行；
           而且按钮被重渲染换掉也不会丢钩子。 */
        var host = (docRef && typeof docRef.addEventListener === 'function') ? docRef : button;
        if (!host || typeof host.addEventListener !== 'function') return;
        try { host.addEventListener('click', handler, true); } catch (error) { /* 忽略 */ }
        /* 松手后 click 一般立刻到；若 1s 内没来（松手在按钮外），主动摘钩子避免误吞后续点击 */
        var upHandler = function () {
          if (!swallow || swallow.handler !== handler) return;
          if (swallow.upTimer !== null) return;
          swallow.upTimer = setTimer(function () {
            if (swallow && swallow.handler === handler) clearSwallow();
          }, 1000);
        };
        /* quiet（滑走）路径连 pointerup 兜底也不挂：不能留 pending timer */
        if (quiet !== true) {
          try { host.addEventListener('pointerup', upHandler, true); } catch (error) { /* 忽略 */ }
        }
        swallow = { target: host, handler: handler, upHandler: upHandler, timer: null, upTimer: null };
        /* quiet：滑走路径不留任何 pending timer，守卫靠「任意一次 click 都摘钩」自愈。
           否则 1.2s 兜底：真正的那次 click 紧跟 pointerup；再长就是误吞别处点击。 */
        if (quiet !== true) {
          swallow.timer = setTimer(function () {
            if (swallow && swallow.handler === handler) clearSwallow();
          }, 1200);
        }
      }

      /** 丸子落回按钮：颜色加重、流光加快，5 秒内慢慢退回常态。 */
      function applyDye() {
        if (!button || !button.setAttribute) return;
        if (restoreTimer !== null) { restoreTimer = clearT(restoreTimer); restoreTimer = null; }
        button.setAttribute('data-ns-dye', 'true');
        restoreTimer = setT(function () {
          restoreTimer = null;
          if (button && button.removeAttribute) button.removeAttribute('data-ns-dye');
        }, 5000);
      }

      function interactive() {
        if (!button) return false;
        if (button.disabled === true) return false;
        if (button.getAttribute && button.getAttribute('aria-disabled') === 'true') return false;
        return button.isConnected !== false;
      }

      return {
        press: function () {
          if (!interactive()) return false;
          /* 同一次按下重复进入（指针捕获、宿主重渲染重绑）直接返回：
             否则会再排一个定时器、把开始时间推后，长按时机就不稳了。 */
          if (down) return true;
          clearSwallow();
          clearTimers();
          down = true;
          exploded = false;
          startAt = clock();
          pressSeq += 1;
          var seq = pressSeq;
          dropAttr('data-send-burst');
          /* 前 100ms 不挂 charge：短按窗口内按钮保持静止（和发送按钮一致）。 */
          chargeTimer = setTimer(function () {
            chargeTimer = null;
            if (!down || exploded) return;
            setAttr('data-send-motion', 'charge');
            /* 转速随蓄力提高：0.38s/圈 → 0.15s/圈，越接近炸开转得越快 */
            var spinStart = clock();
            var spinTick = function () {
              if (!down || exploded) return;
              var ratio = Math.max(0, Math.min(1, (clock() - spinStart) / (SEND_LONG_PRESS_MS - SEND_CHARGE_DELAY_MS)));
              if (button && button.style && typeof button.style.setProperty === 'function') {
                button.style.setProperty('--dsh-aux-spin', (0.38 - 0.23 * ratio).toFixed(3) + 's');
              }
              requestFrame(spinTick);
            };
            requestFrame(spinTick);
          }, SEND_CHARGE_DELAY_MS);
          var burstTick = function () {
            burstTimer = null;
            /* 只认「当前这一次按下」排出来的定时器：指针捕获 / 宿主重渲染
               可能让同一次长按多次进入 press()，旧定时器绝不能提前把它炸开。 */
            if (seq !== pressSeq) return;
            if (!down || exploded) return;
            exploded = true;
            /* 先摘 charge：`[data-send-motion="charge"]` 是无限旋转动画，
               炸开期间按钮虽被藏起来，收尾那一帧会「露出来还在转」。 */
            dropAttr('data-send-motion');
            setAttr('data-send-burst', 'true');
            armSwallow();
            try { explode(button); } catch (error) { /* 忽略 */ }
          };
          burstTimer = setTimer(burstTick, SEND_LONG_PRESS_MS);
          return true;
        },
        release: function () {
          if (exploded) {
            down = false;
            clearTimers();
            dropAttr('data-send-motion');
            /* 按住超过吞点守卫的兜底时长才松手：补挂一次，菜单不能被顺带打开。 */
            armSwallow(true);
            return;
          }
          var elapsed = clock() - startAt;
          down = false;
          clearTimers();
          /* 和发送按钮共用同一个决策函数，点按 / 长按窗口完全对齐（不再各算各的）。 */
          var decision = sendPressDecision(elapsed, {
            interactive: interactive(),
            reducedMotion: prefersReducedMotion()
          });
          if (decision === 'hold') {
            dropAttr('data-send-motion');
            armSwallow();
            return;
          }
          settle();
        },
        cancel: function (swallowIt) {
          /* 和发送按钮同一条规则：移出判定区必须吞；其它取消没有 click 就不挂守卫 */
          down = false;
          clearTimers();
          if (swallowIt === true) armSwallow(true);
          if (!exploded) settle();
        },
        node: function () { return button; },
        adopt: function (next) {
          if (!next || next === button) return;
          dropAttr('data-send-burst');
          button = next;
          setAttr('data-attfx-aux', 'true');
          if (down && !exploded && clock() - startAt >= SEND_CHARGE_DELAY_MS) setAttr('data-send-motion', 'charge');
          else if (exploded) setAttr('data-send-burst', 'true');
        },
        adoptLive: function () {
          if (!button || button.isConnected !== false) return null;
          var live = null;
          try {
            var picks = pickAuxButtons(docRef);
            if (picks && picks.length) live = picks[0];
          } catch (error) { live = null; }
          if (live) { this.adopt(live); return button; }
          return null;
        },
        isCharging: function () { return down && !exploded; },
        isExploded: function () { return exploded; },
        markBurstDone: function () {
          exploded = false;
          /* 不在这里 clearSwallow()：动画结束时长按可能还按着，
             松手那一下的 click 还要靠它吞掉（否则命令菜单被打开）。 */
          settle();
        },
        dispose: function () {
          down = false;
          exploded = false;
          clearTimers();
          clearSwallow();
          settle();
        }
      };
    }

    /** 把同款特效挂到 composer 的 + 按钮上（浅黄 + 长按旋转震动 + 炸开飞回）。 */
    function installAuxEffects(ctx, sendFx) {
      var doc = typeof document !== 'undefined' ? document : null;
      if (!doc || !doc.head || typeof doc.createElement !== 'function') return;

      var tracked = [];

      var AUX_FLY_MS = 620;
      var AUX_MERGE_MS = 340;
      var AUX_HOLD_MS = 170;
    
      function clamp01(value) {
        return value < 0 ? 0 : value > 1 ? 1 : value;
      }

      /** 回位时先冲过头再弹回（easeOutBack），比线性「吸回去」有弹性。 */
      function easeOutBack(t) {
        var c = 1.5;
        var u = t - 1;
        return 1 + (c + 1) * u * u * u + c * u * u;
      }

      /**
       * + 按钮的炸开：整圆按不等宽扇形切开（合起来是一个正圆、直径 = 按钮短边），
       * 扇形放射飞散 + 自转，再带「冲过头」的弹回拼成圆，最后换成同尺寸圆封口块。
       */
      function auxBurst(button, done) {
        var finish = function () { if (done) done(); };
        if (prefersReducedMotion()) { finish(); return; }
        var body = doc.body;
        if (!body || !button || typeof button.getBoundingClientRect !== 'function') { finish(); return; }
        var rect;
        try { rect = button.getBoundingClientRect(); } catch (error) { finish(); return; }
        if (!rect || !(rect.width >= 8) || !(rect.height >= 6)) { finish(); return; }

        var disc = auxDiscRect(rect);
        var sectors = auxSectorPolygons(AUX_SECTORS, 6);
        if (!sectors.length) { finish(); return; }

        /* 视口尺寸与回弹：碎片不许飞出窗口，碰到边就折返（三角波，天然来回弹） */
        var viewport = {
          w: (typeof window !== 'undefined' && window.innerWidth > 0) ? window.innerWidth : 1024,
          h: (typeof window !== 'undefined' && window.innerHeight > 0) ? window.innerHeight : 768
        };
        var halfSize = disc.size / 2;
        var EDGE_MARGIN = 6;
        var bounceTo = function (value, min, max) {
          var span = max - min;
          if (!(span > 0)) return min;
          var local = value - min;
          var doubled = span * 2;
          local = ((local % doubled) + doubled) % doubled;
          if (local > span) local = doubled - local;
          return min + local;
        };
        var reachLimit = function (angle) {
          var margin = 10;
          var dx = Math.cos(angle);
          var dy = Math.sin(angle);
          var limitX = dx > 0 ? (viewport.w - margin - disc.cx) / dx : (margin - disc.cx) / dx;
          var limitY = dy > 0 ? (viewport.h - margin - disc.cy) / dy : (margin - disc.cy) / dy;
          var limit = Math.min(limitX > 0 ? limitX : 0, limitY > 0 ? limitY : 0);
          return Math.max(18, limit * 0.9);
        };

        var overlay = doc.createElement('div');
        overlay.className = 'dsh-att-fx__boom dsh-att-fx__boom--aux';
        if (overlay.setAttribute) overlay.setAttribute('aria-hidden', 'true');
        overlay.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:' + OVERLAY_Z
          + ';overflow:hidden;contain:layout style paint';

        var pieces = [];
        var k;
        for (k = 0; k < sectors.length; k += 1) {
          var sector = sectors[k];
          var vector = auxSectorVector(sector, k);
          var node = doc.createElement('div');
          node.className = 'dsh-att-fx__shard dsh-att-fx__wedge';
          if (node.setAttribute) node.setAttribute('aria-hidden', 'true');
          node.style.position = 'absolute';
          node.style.left = disc.left + 'px';
          node.style.top = disc.top + 'px';
          node.style.width = disc.size + 'px';
          node.style.height = disc.size + 'px';
          node.style.borderRadius = '50%';
          node.style.background = k % 2 === 0 ? AUX_PILL_GRADIENT : AUX_PILL_GRADIENT_HOVER;
          node.style.clipPath = sector.clip;
          node.style.webkitClipPath = sector.clip;
          node.style.willChange = 'transform';
          overlay.appendChild(node);
          pieces.push({ node: node, vector: vector, rot: 0, scale: 1, x: 0, y: 0, delay: k * 8 });
        }

        /* 六颗亮点：只做「炸开的余韵」，不参与拼接，自动淡出。 */
        for (k = 0; k < 6; k += 1) {
          var chip = doc.createElement('div');
          chip.className = 'dsh-att-fx__chip--aux';
          chip.style.left = disc.cx + 'px';
          chip.style.top = disc.cy + 'px';
          var angle = (Math.PI * 2 * k) / 6 + 0.5;
          var reach = Math.min(120 + (k % 3) * 44, reachLimit(angle));
          if (chip.style.setProperty) {
            chip.style.setProperty('--dsh-cx', Math.round(Math.cos(angle) * reach) + 'px');
            chip.style.setProperty('--dsh-cy', Math.round(Math.sin(angle) * reach) + 'px');
          }
          chip.style.animationDelay = (k * 22) + 'ms';
          overlay.appendChild(chip);
        }

        body.appendChild(overlay);

        var paint = function (piece) {
          if (!piece || !piece.node || !piece.node.style) return;
          piece.node.style.transform = 'translate3d(' + Math.round(piece.x * 100) / 100 + 'px,'
            + Math.round(piece.y * 100) / 100 + 'px,0) rotate(' + Math.round(piece.rot) + 'deg) scale('
            + Math.round(piece.scale * 1000) / 1000 + ')';
        };

        var phase = 'fly';
        var phaseStart = clockNow();
        var from = null;
        var sealed = false;
        var sealNode = null;
        var holdTimer = null;

        /* 收尾只做一次：撤 overlay、把按钮放回来。 */
        var settled = false;
        var finishedDone = false;
        var guard = null;
        var endNow = function () {
          if (settled) return;
          settled = true;
          if (guard !== null) { clearTimeout(guard); guard = null; }
          if (holdTimer !== null) { clearTimeout(holdTimer); holdTimer = null; }
          if (typeof window !== 'undefined' && window.removeEventListener) {
            try { window.removeEventListener('resize', endNow); } catch (error) { /* 忽略 */ }
          }
          if (!finishedDone) finish();
          if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
        };
        guard = setTimeout(endNow, AUX_FLY_MS + AUX_MERGE_MS + AUX_HOLD_MS + 700);
        if (typeof window !== 'undefined' && window.addEventListener) {
          try { window.addEventListener('resize', endNow); } catch (error) { /* 忽略 */ }
        }

        /* 拼好后的封口圆片：就是按钮本身的形状，拼上不留缝、不闪空帧 */
        var createSeal = function () {
          var seal = doc.createElement('div');
          seal.className = 'dsh-att-fx__seal';
          if (seal.setAttribute) seal.setAttribute('aria-hidden', 'true');
          seal.style.position = 'absolute';
          seal.style.left = disc.left + 'px';
          seal.style.top = disc.top + 'px';
          seal.style.width = disc.size + 'px';
          seal.style.height = disc.size + 'px';
          seal.style.borderRadius = '50%';
          seal.style.background = AUX_PILL_GRADIENT;
          seal.style.boxShadow = 'none';
          seal.style.pointerEvents = 'none';
          return seal;
        };

        var loop = function () {
          var stamp = clockNow();
          var elapsed = stamp - phaseStart;

          if (phase === 'fly') {
            var t = clamp01(elapsed / AUX_FLY_MS);
            /* 起手就冲：前 40% 时间飞出 ~80% 距离 */
            var eased = t >= 1 ? 1 : 1 - Math.pow(2, -10 * t);
            var minX = EDGE_MARGIN + halfSize;
            var maxX = viewport.w - EDGE_MARGIN - halfSize;
            var minY = EDGE_MARGIN + halfSize;
            var maxY = viewport.h - EDGE_MARGIN - halfSize;
            for (var i = 0; i < pieces.length; i += 1) {
              var piece = pieces[i];
              /* 每片按角度错开 8ms 起飞：「逐片被掀开」而不是整圈同时炸 */
              var localT = clamp01((elapsed - (piece.delay || 0)) / AUX_FLY_MS);
              var localEased = localT >= 1 ? 1 : 1 - Math.pow(2, -10 * localT);
              var absX = disc.cx + piece.vector.dirX * piece.vector.dist * localEased;
              var absY = disc.cy + piece.vector.dirY * piece.vector.dist * localEased;
              piece.x = bounceTo(absX, minX, maxX) - disc.cx;
              piece.y = bounceTo(absY, minY, maxY) - disc.cy;
              piece.rot = piece.vector.rot * localEased;
              piece.scale = 1 + 0.22 * localEased - 0.08 * localEased * localEased;
              paint(piece);
            }
            if (t >= 1) {
              phase = 'merge';
              phaseStart = stamp;
              from = pieces.map(function (item) {
                return { x: item.x, y: item.y, rot: item.rot, scale: item.scale };
              });
            }
            requestFrame(loop);
            return;
          }

          if (phase === 'merge') {
            /* 和发送按钮同一套回拼曲线：easeOutBack，先冲过头再收住 */
            var amount = clamp01(elapsed / AUX_MERGE_MS);
            var back = easeOutBack(amount);
            for (var m = 0; m < pieces.length; m += 1) {
              var shard = pieces[m];
              var origin = from[m];
              shard.x = origin.x * (1 - back);
              shard.y = origin.y * (1 - back);
              shard.rot = origin.rot * (1 - back);
              shard.scale = origin.scale + (1 - origin.scale) * back;
              paint(shard);
            }
            if (amount >= 1 && !sealed) {
              sealed = true;
              sealNode = createSeal();
              overlay.appendChild(sealNode);
              for (var d = 0; d < pieces.length; d += 1) {
                if (pieces[d].node.parentNode) pieces[d].node.parentNode.removeChild(pieces[d].node);
              }
              phase = 'hold';
              phaseStart = stamp;
            }
            requestFrame(loop);
            return;
          }

          if (phase === 'hold') {
            if (holdTimer === null && elapsed >= AUX_HOLD_MS) {
              /* 顺序和发送按钮对齐：先把真按钮放回来（拼好即现身），
                 封口块再在它上面淡出 —— 反过来会先露出空窗口、再"啪"地跳出按钮。 */
              finish();
              finishedDone = true;
              if (sealNode && sealNode.style) {
                sealNode.style.transition = 'opacity .16s ease-out';
                sealNode.style.opacity = '0';
              }
              if (overlay.style) {
                overlay.style.transition = 'opacity .16s ease-out';
                overlay.style.opacity = '0';
              }
              holdTimer = setTimeout(endNow, 170);
              return;
            }
            if (holdTimer === null) requestFrame(loop);
          }
        };
        requestFrame(loop);
      }

      /** 炸开瞬间的装饰层：一圈扩散的金色光环 + 8 颗金尘（不参与拼接几何）。 */
      function spawnDecor(button) {
        var body = doc.body;
        if (!body || !button || typeof button.getBoundingClientRect !== 'function') return;
        var rect;
        try { rect = button.getBoundingClientRect(); } catch (error) { return; }
        if (!rect || !(rect.width > 0)) return;
        var cx = rect.left + rect.width / 2;
        var cy = rect.top + rect.height / 2;
        var layer = doc.createElement('div');
        layer.className = 'dsh-att-fx__decor';
        if (layer.setAttribute) layer.setAttribute('aria-hidden', 'true');
        layer.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:' + (OVERLAY_Z - 1) + ';overflow:hidden';
        var ring = doc.createElement('div');
        ring.className = 'dsh-att-fx__ring--aux';
        var size = Math.max(rect.width, rect.height) * 2.2;
        ring.style.left = cx + 'px';
        ring.style.top = cy + 'px';
        ring.style.width = size + 'px';
        ring.style.height = size + 'px';
        layer.appendChild(ring);
        var ring2 = doc.createElement('div');
        ring2.className = 'dsh-att-fx__ring--aux';
        ring2.style.left = cx + 'px';
        ring2.style.top = cy + 'px';
        ring2.style.width = size * 0.72 + 'px';
        ring2.style.height = size * 0.72 + 'px';
        ring2.style.animationDelay = '90ms';
        ring2.style.opacity = '.7';
        layer.appendChild(ring2);
        for (var i = 0; i < 8; i += 1) {
          var angle = (Math.PI * 2 * i) / 8 + 0.35;
          var reach = 30 + (i % 3) * 9;
          var spark = doc.createElement('div');
          spark.className = 'dsh-att-fx__spark--aux';
          spark.style.left = cx + 'px';
          spark.style.top = cy + 'px';
          if (spark.style.setProperty) {
            spark.style.setProperty('--dsh-sx', Math.round(Math.cos(angle) * reach) + 'px');
            spark.style.setProperty('--dsh-sy', Math.round(Math.sin(angle) * reach) + 'px');
          }
          spark.style.animationDelay = (i * 18) + 'ms';
          layer.appendChild(spark);
        }
        body.appendChild(layer);
        setTimeout(function () {
          if (layer.parentNode) layer.parentNode.removeChild(layer);
        }, 1100);
      }

      function decorate(button) {
        if (!button || button.__dshAttAux) return;
        button.__dshAttAux = true;
        /* 和发送按钮一致：不放入场动画，切换会话时按钮首帧就是最终样式 */
        if (button.setAttribute) button.setAttribute('data-attfx-aux', 'true');
        var inTimer = null;
        var press = auxPressController(button, {
          document: doc,
          onExplode: function (target) {
            var node = target || button;
            spawnDecor(node);
            if (press && typeof press.markBurstDone === 'function') {
              auxBurst(node, function () { press.markBurstDone(); });
            } else if (sendFx && typeof sendFx.burst === 'function') {
              sendFx.burst(node, 'aux');
            }
          }
        });
        button.__dshAttAuxPress = press;
        button.__dshAttAuxBind = bindSendButtonHandlers(button, press);
        button.__dshAttAuxTimer = inTimer;
        tracked.push(button);
      }

      function reconcile() {
        for (var i = tracked.length - 1; i >= 0; i -= 1) {
          var node = tracked[i];
          if (node && node.isConnected !== false) continue;
          if (node && node.__dshAttAuxBind && typeof node.__dshAttAuxBind.detach === 'function') {
            node.__dshAttAuxBind.detach();
          }
          if (node && node.__dshAttAuxPress && typeof node.__dshAttAuxPress.dispose === 'function') {
            node.__dshAttAuxPress.dispose();
          }
          if (node && node.__dshAttAuxTimer) clearTimeout(node.__dshAttAuxTimer);
          tracked.splice(i, 1);
        }
      }

      function step() {
        var buttons = pickAuxButtons(doc);
        for (var i = 0; i < buttons.length; i += 1) {
          var button = buttons[i];
          decorate(button);
          /* 自愈：动画早已结束（或中途异常）却还挂着「隐身」属性 —— 摘掉，别让按钮点不了 */
          var press = button.__dshAttAuxPress;
          var exploding = press && typeof press.isExploded === 'function' && press.isExploded();
          if (!exploding && button.getAttribute && button.getAttribute('data-send-burst') === 'true') {
            button.removeAttribute('data-send-burst');
          }
        }
        reconcile();
      }

      var queued = false;
      function schedule() {
        if (queued) return;
        queued = true;
        setTimeout(function () {
          queued = false;
          step();
        }, 160);
      }

      ctx.effect(function () {
        step();
        var observer = null;
        if (typeof MutationObserver === 'function' && doc.body) {
          observer = new MutationObserver(function (records) {
            for (var i = 0; i < (records ? records.length : 0); i += 1) {
              var target = records[i] && records[i].target;
              /* 只跳过自己炸开层那一条，别把同批的宿主变更整批丢掉 */
              if (target && typeof target.closest === 'function'
                && target.closest('.dsh-att-fx__boom')) continue;
            }
            if (composerTouched(records)) {
              step();
              schedule();
              return;
            }
            schedule();
          });
          /* + 按钮在「文件/指令」两态之间切换也常常只换属性，不换节点 */
          observer.observe(doc.body, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ['class', 'disabled', 'aria-disabled', 'aria-label', 'aria-expanded', 'data-state']
          });
        }
        return function () {
          if (observer) observer.disconnect();
          for (var i = 0; i < tracked.length; i += 1) {
            var node = tracked[i];
            if (node.__dshAttAuxBind && typeof node.__dshAttAuxBind.detach === 'function') node.__dshAttAuxBind.detach();
            if (node.__dshAttAuxPress && typeof node.__dshAttAuxPress.dispose === 'function') node.__dshAttAuxPress.dispose();
            if (node.__dshAttAuxTimer) clearTimeout(node.__dshAttAuxTimer);
            node.__dshAttAux = false;
            node.__dshAttAuxBind = null;
            node.__dshAttAuxPress = null;
            if (node.removeAttribute) {
              node.removeAttribute('data-attfx-aux');
              node.removeAttribute('data-send-motion');
              node.removeAttribute('data-send-burst');
            }
          }
          tracked.length = 0;
        };
      }, 'agent-team-toggle: aux fx');
    }

    /* ── 插件入口 ────────────────────────────────────────────────────── */

    /** 只声明确定存在的服务；多声明一个会让 fiber 停在 PENDING。 */
    var inject = ['slots', 'locale', 'sessions', 'remote', 'remote.agentTeams'];

/* ═══════════════════════════════════════════════════════════════
       新会话按钮：捻光成丸（青绿 → 薄荷）
       静止：图标与文字染青绿、底下一层淡光。
       按住：按钮的颜色被「抽」走（本体褪成白），光条从按钮持续抽向指针，
             550ms 内在指针处收束成一颗会转的「螺旋丸」，之后跟着指针走。
       松手：光条回到按钮、按钮「展开」重现（不开新会话，再点一下才开）。
       不到 550ms 松手：光条散掉、什么也不开。 */
    /* ── 新会话按钮：光条缠丸（青绿 → 薄荷）────────────────────────── */

    /* ── 新会话按钮：光丝缠球（青绿 → 薄荷）v3 ────────────────────── */

/** 新会话按钮：光丝先「射出去」，力度越大弧越大，再拐向指针；到球边卷进去渐隐。松手整团飞回按钮，然后才给按钮上色。 */
    var NEW_SESSION_FX_CSS = [
      '.dsh-ns-root{position:fixed;inset:0;pointer-events:none;z-index:2147482100;overflow:hidden}',
      '[data-ns-idle="true"]{position:relative;overflow:hidden;border-radius:8px;color:#5fd8cc!important;transition:color .5s ease}',
      '[data-ns-idle="true"] svg{color:inherit!important;transition:filter .3s ease}',
      '[data-ns-idle="true"]::before{content:"";position:absolute;inset:0;border-radius:inherit;pointer-events:none;opacity:1;transition:opacity .6s ease;background:linear-gradient(135deg,rgba(63,230,213,.18),rgba(63,230,213,.06) 55%,rgba(63,230,213,.14))}',
      '[data-ns-idle="true"]::after{content:"";position:absolute;inset:0;pointer-events:none;background:linear-gradient(100deg,rgba(63,230,213,0) 35%,rgba(63,230,213,.24) 48%,rgba(255,255,255,.36) 50%,rgba(63,230,213,.24) 52%,rgba(63,230,213,0) 65%);transform:translateX(-130%);animation:dshNsFlow 2.5s ease-in-out infinite;mix-blend-mode:screen}',
      '[data-ns-idle="true"]:hover::after{animation-duration:1.9s}',
      '@keyframes dshNsFlow{0%{transform:translateX(-130%)}55%,100%{transform:translateX(130%)}}',
      '[data-ns-drain="true"]::before{opacity:.12}',
      '[data-ns-drain="true"]::after{opacity:0}',
      '[data-ns-dye="true"]{color:#b6fff7!important;transition:color 5s ease}',
      '[data-ns-dye="true"]::before{background:linear-gradient(135deg,rgba(63,230,213,.44),rgba(63,230,213,.1) 48%,rgba(63,230,213,.34));animation:dshNsWash 1.6s ease-out 1;transition:opacity 5s ease,background 5s ease}',
      '@keyframes dshNsWash{0%{opacity:.15}30%{opacity:1}100%{opacity:.5}}',
      '[data-ns-dye="true"]::after{animation:dshNsFlow 1.1s ease-in-out infinite}',
      '.dsh-ns-ball{position:fixed;left:0;top:0;width:64px;height:64px;margin:-32px 0 0 -32px;pointer-events:none;opacity:0;transition:opacity .2s ease}',
      '.dsh-ns-swirl{position:absolute;inset:0;border-radius:50%;opacity:0;transform:scale(.5);background:radial-gradient(circle at 42% 38%,rgba(255,255,255,.96) 0 7%,rgba(206,255,249,.82) 16%,rgba(96,242,224,.55) 32%,rgba(38,196,180,.32) 52%,rgba(14,104,96,.14) 68%,rgba(10,80,74,0) 80%);box-shadow:0 0 20px rgba(63,230,213,.4),0 0 58px rgba(63,230,213,.15);transition:opacity .26s ease,transform .34s cubic-bezier(.2,.9,.2,1)}',
      '.dsh-ns-swirl::before{content:"";position:absolute;inset:5%;border-radius:50%;background:conic-gradient(from 0deg,rgba(255,255,255,0) 0%,rgba(222,255,250,.85) 10%,rgba(63,230,213,.06) 28%,rgba(63,230,213,.62) 46%,rgba(255,255,255,0) 64%,rgba(190,255,248,.5) 80%,rgba(63,230,213,0) 100%);-webkit-mask:radial-gradient(circle,transparent 36%,#000 52%,#000 74%,transparent 84%);mask:radial-gradient(circle,transparent 36%,#000 52%,#000 74%,transparent 84%);animation:dshNsSpin 1.15s linear infinite;mix-blend-mode:screen}',
      '.dsh-ns-swirl::after{content:"";position:absolute;left:43%;top:38%;width:16%;height:16%;border-radius:50%;background:rgba(255,255,255,.92);filter:blur(1px)}',
      '@keyframes dshNsSpin{to{transform:rotate(360deg)}}',
      '.dsh-ns-ball[data-ns-swirl="on"] .dsh-ns-swirl{opacity:1;transform:scale(1);animation:dshNsBloom 1.6s ease-in-out infinite}',
      '@keyframes dshNsBloom{0%,100%{filter:brightness(1)}50%{filter:brightness(1.12)}}',
      '.dsh-ns-strip{position:fixed;left:0;top:0;width:50px;height:2px;margin-top:-1px;border-radius:2px;pointer-events:none;transform-origin:50% 50%;background:linear-gradient(90deg,rgba(63,230,213,0),rgba(126,246,230,.52) 55%,rgba(246,255,254,.96));box-shadow:0 0 6px rgba(63,230,213,.42);will-change:transform,opacity}',
      '.dsh-ns-dye{position:fixed;border-radius:10px;pointer-events:none;background:radial-gradient(closest-side,rgba(63,230,213,.18),rgba(63,230,213,.03) 70%,transparent)}',
      '.dsh-ns-rays{position:fixed;width:0;height:0;pointer-events:none}',
      '.dsh-ns-ray{position:absolute;left:0;top:0;width:2px;height:16px;margin:-1px 0 0 -1px;border-radius:2px;transform-origin:50% 0;background:linear-gradient(180deg,rgba(240,255,252,.95),rgba(63,230,213,0));animation:dshNsRay .34s ease-out forwards}',
      '@keyframes dshNsRay{0%{opacity:1;translate:0 0;scale:1 .3}100%{opacity:0;translate:0 16px;scale:1 1}}',
      '@media (prefers-reduced-motion:reduce){[data-ns-idle="true"]::after{animation:none}.dsh-ns-swirl::before{animation:none}.dsh-ns-ball[data-ns-swirl="on"] .dsh-ns-swirl{animation:none}.dsh-ns-ray{animation:none}}'
    ].join('\n');

    /** 找到输入框里那颗「添加文件或调用指令」（+）按钮。 */
    /** 吞掉紧随其后的一次 click（capture 阶段、只吞一次），返回取消函数。 */
    function swallowClickOn(doc, button, timeoutMs) {
      if (!doc || typeof doc.addEventListener !== 'function') return null;
      var spent = false;
      var timer = null;
      function unhook() {
        if (spent) return;
        spent = true;
        if (timer !== null) { clearTimeout(timer); timer = null; }
        try { doc.removeEventListener('click', handler, true); } catch (error) {}
      }
      function handler(event) {
        if (event) {
          if (typeof event.preventDefault === 'function') event.preventDefault();
          if (typeof event.stopPropagation === 'function') event.stopPropagation();
          if (typeof event.stopImmediatePropagation === 'function') event.stopImmediatePropagation();
        }
        unhook();
      }
      try { doc.addEventListener('click', handler, true); } catch (error) { return null; }
      timer = setTimeout(unhook, typeof timeoutMs === 'number' && timeoutMs > 0 ? timeoutMs : 1200);
      return unhook;
    }

    function pickNewSessionButton(doc) {
      if (!doc || typeof doc.querySelector !== 'function') return null;
      var row = doc.querySelector('[class*="_newSessionRow"]');
      if (row && typeof row.querySelector === 'function') {
        var inside = row.querySelector('button') || row.querySelector('[role="button"]');
        if (inside) return inside;
      }
      return doc.querySelector('[data-composer-card] button[aria-haspopup="listbox"]')
        || doc.querySelector('button[aria-haspopup="listbox"][class*="_add"]')
        || doc.querySelector('button[aria-haspopup="listbox"][aria-label="添加文件或调用指令"]')
        || null;
    }

    /** 清掉已经不归任何按钮所有的旧覆盖层（只在极少数异常情况下会残留）。 */
    function sweepNsOrphans(keep) {
      if (typeof document === 'undefined' || !document.querySelectorAll) return;
      var nodes = document.querySelectorAll('.dsh-att-fx-ns');
      for (var i = 0; i < nodes.length; i += 1) {
        var node = nodes[i];
        if (node === keep) continue;
        var owner = node.__dshNsButton;
        if (owner && owner.__dshNsLight) continue;
        try { if (node.parentNode) node.parentNode.removeChild(node); } catch (error) {}
      }
    }

    var NS_EMIT_MS = 42;
    var NS_FLY_MS = 640;
    var NS_ARRIVE_MS = 240;
    var NS_MAX_FILAMENTS = 64;
    var NS_TILT = 0.62;
    var NS_BALL_SIZE = 56;
    var NS_RING_R = 22;
    var NS_FORM_MS = 550;
    var NS_LONG_PRESS_MS = 550;
    var NS_TAP_MS = 140;
    var NS_SWALLOW_MS = 1200;
    var NS_ABORT_MS = 200;
    var NS_OPEN_MS = 260;
    var NS_RETURN_MS = 700;
    var NS_DYE_MS = 1500;
    var NS_DYE_FADE_MS = 600;
    var NS_SHOT_MIN = 46;
    var NS_SHOT_MAX = 190;
    var NS_FAN_SPREAD = 1.42;
    var NS_FAN_BASE = 0.26;
    var NS_FAN_GAIN = 0.24;
    var NS_STRIP_LEN = 50;
    var NS_STRIP_THICK = 2;
    var NS_FLY_EASE = 3.2;
    var NS_RAY_COUNT = 10;

    function nsRand(seed) {
      var x = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
      return x - Math.floor(x);
    }

    function nsClampNumber(value) {
      if (value < 0) return 0;
      if (value > 1) return 1;
      return value;
    }

    function nsEaseOutCubic(t) {
      t = nsClampNumber(t);
      return 1 - Math.pow(1 - t, 3);
    }

    function nsEaseInOut(t) {
      t = nsClampNumber(t);
      return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
    }

    function nsUnit(from, to) {
      var dx = to.x - from.x;
      var dy = to.y - from.y;
      var len = Math.sqrt(dx * dx + dy * dy);
      if (!len) return null;
      return { x: dx / len, y: dy / len };
    }

    function nsRotate(vec, angle) {
      var c = Math.cos(angle);
      var s = Math.sin(angle);
      return { x: vec.x * c - vec.y * s, y: vec.x * s + vec.y * c };
    }

    function nsBezier(a, c, b, t) {
      var u = 1 - t;
      return {
        x: u * u * a.x + 2 * u * t * c.x + t * t * b.x,
        y: u * u * a.y + 2 * u * t * c.y + t * t * b.y
      };
    }

    function nsClampPoint(x, y, view, last) {
      if (typeof x !== 'number' || typeof y !== 'number' || !isFinite(x) || !isFinite(y)) {
        return last ? { x: last.x, y: last.y } : { x: 0, y: 0 };
      }
      var width = view && view.width ? view.width : 0;
      var height = view && view.height ? view.height : 0;
      if (width > 0 && height > 0 && (x < -2 || y < -2 || x > width + 2 || y > height + 2)) {
        return last ? { x: last.x, y: last.y } : {
          x: Math.max(2, Math.min(width - 2, x)),
          y: Math.max(2, Math.min(height - 2, y))
        };
      }
      return { x: x, y: y };
    }

    /**
     * 光丝轨迹：先按「力度」朝外射出去（力度越大射得越远、后面的弧越大），
     * 再从外头画一条大弧拐到指针处——头一直顺着速度方向，像被拽过来。
     */
    /**
     * 光丝轨迹 —— 同一族二次贝塞尔曲线：
     * 所有光丝共用「按钮 → 指针」两个端点，控制点落在绕弦中点的半圆上（u 决定弧的胖瘦与朝向），
     * 于是远看是一束收向指针的扇面（像被拉紧的一把光丝），近看每条的弧都不一样。
     * 「力度」靠动画速度表达：起手加速冲出去，尾段减速沉进丸子。
     */
    function nsFanControl(anchor, target, u) {
      var bx = target.x - anchor.x;
      var by = target.y - anchor.y;
      var length = Math.sqrt(bx * bx + by * by) || 1;
      var ux = bx / length;
      var uy = by / length;
      var nx = -uy;
      var ny = ux;
      var angle = u * NS_FAN_SPREAD;
      var radius = length * (NS_FAN_BASE + NS_FAN_GAIN * Math.abs(u));
      return {
        x: anchor.x + bx * 0.5 + (Math.cos(angle) * ux + Math.sin(angle) * nx) * radius,
        y: anchor.y + by * 0.5 + (Math.cos(angle) * uy + Math.sin(angle) * ny) * radius
      };
    }

    function nsFanPoint(anchor, target, u, p) {
      var c = nsFanControl(anchor, target, u);
      var m = 1 - p;
      return {
        x: m * m * anchor.x + 2 * m * p * c.x + p * p * target.x,
        y: m * m * anchor.y + 2 * m * p * c.y + p * p * target.y
      };
    }

    function nsFanAngle(anchor, target, u, p) {
      var c = nsFanControl(anchor, target, u);
      var m = 1 - p;
      var dx = 2 * m * (c.x - anchor.x) + 2 * p * (target.x - c.x);
      var dy = 2 * m * (c.y - anchor.y) + 2 * p * (target.y - c.y);
      return Math.atan2(dy, dx);
    }

    /** 兼容旧签名：seed 决定这条光丝落在族里的哪一条。 */
    function nsShotPath(anchor, target, t, seed) {
      return nsFanPoint(anchor, target, nsRand(seed) * 2 - 1, t);
    }

    function nsPathAngle(anchor, target, t, seed) {
      return nsFanAngle(anchor, target, nsRand(seed) * 2 - 1, t);
    }

    function nsOrbitPoint(center, radius, angle) {
      return {
        x: center.x + Math.cos(angle) * radius,
        y: center.y + Math.sin(angle) * radius * NS_TILT
      };
    }

    /**
     * 光丝 + 光球。可选注入 now / requestFrame / cancelFrame / setTimeout / clearTimeout / document / view / reducedMotion（测试用）。
     */
    function newSessionLight(button, options) {
      options = options || {};
      var docRef = options.document || (typeof document !== 'undefined' ? document : null);
      if (!button || !docRef || !docRef.body) return null;
      var view = options.view || (typeof window !== 'undefined' ? window : { width: 1280, height: 800 });
      var now = options.now || (typeof performance !== 'undefined' && performance.now ? function () { return performance.now(); } : function () { return Date.now(); });
      var request = options.requestFrame || (typeof requestAnimationFrame === 'function' ? requestAnimationFrame : function (cb) { return setTimeout(function () { cb(now()); }, 16); });
      var cancel = options.cancelFrame || (typeof cancelAnimationFrame === 'function' ? cancelAnimationFrame : clearTimeout);
      var schedule = options.setTimeout || setTimeout;
      var unschedule = options.clearTimeout || clearTimeout;
      var reduced = options.reducedMotion !== undefined ? !!options.reducedMotion : !!(typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

      var root = docRef.createElement('div');
      root.className = 'dsh-ns-root';
      root.setAttribute('data-ns-overlay', 'true');

      var ball = docRef.createElement('div');
      ball.className = 'dsh-ns-ball';
      var swirl = docRef.createElement('div');
      swirl.className = 'dsh-ns-swirl';
      ball.appendChild(swirl);
      root.appendChild(ball);
      docRef.body.appendChild(root);

      var rect = (typeof button.getBoundingClientRect === 'function' ? button.getBoundingClientRect() : null)
        || { left: 0, top: 0, width: 32, height: 32, right: 32, bottom: 32 };
      var anchor = { x: rect.left + rect.width * 0.5, y: rect.top + rect.height * 0.5 };
      var home = { x: anchor.x, y: anchor.y };

      var pointer = nsClampPoint(Number(options.x), Number(options.y), view, { x: anchor.x + 96, y: anchor.y });
      var ballAt = { x: pointer.x, y: pointer.y };
      var strands = [];
      var phase = 'forming';
      var formed = false;
      var settled = false;
      var arrived = 0;
      var last = 0;
      var spawnAt = -1000;
      var flown = 0;
      var swirlOn = false;
      var startAt = now();
      var retStart = 0;
      var retFrom = null;
      var dyeAt = 0;
      var dyeNode = null;
      var rays = null;
      var ended = false;

      if (reduced) {
        ball.setAttribute('data-ns-swirl', 'on');
        swirlOn = true;
      }

      ball.style.left = ballAt.x + 'px';
      ball.style.top = ballAt.y + 'px';
      ball.style.opacity = reduced ? '1' : '0.35';

      function requestTick(fn) { return request(fn); }

      function spawnStrip() {
        var el = docRef.createElement('div');
        el.className = 'dsh-ns-strip';
        var u = nsRand(flown * 1.7 + 3) * 2 - 1;
        var bias = nsRand(flown * 2.9 + 17);
        if (bias > 0.68) u = -Math.abs(u);
        el.style.width = NS_STRIP_LEN + 'px';
        strands.push({
          el: el,
          u: u,
          born: now(),
          life: NS_FLY_MS * (0.86 + nsRand(flown + 5) * 0.3)
        });
        root.appendChild(el);
        flown += 1;
      }

      function paintStrip(strip, time) {
        var age = time - strip.born;
        var t = Math.min(1, Math.max(0, age / strip.life));
        var eased = 1 - Math.pow(1 - t, NS_FLY_EASE);
        var point = nsFanPoint(anchor, ballAt, strip.u, eased);
        var angle = nsFanAngle(anchor, ballAt, strip.u, eased);
        if (!strip.el.style) strip.el.style = {};
        strip.el.style.left = (point.x - NS_STRIP_LEN * 0.5) + 'px';
        strip.el.style.top = (point.y - NS_STRIP_THICK * 0.5) + 'px';
        strip.el.style.transform = 'rotate(' + (angle * 180 / Math.PI) + 'deg) scaleX(' + (0.5 + 0.5 * eased) + ')';
        /* 快贴到丸子时逐渐隐去：1.2 个球径开始淡，碰到球心时彻底消失 */
        var dx = point.x - ballAt.x;
        var dy = point.y - ballAt.y;
        var dist = Math.sqrt(dx * dx + dy * dy);
        var fadeFrom = NS_BALL_SIZE * 1.2;
        var ballEdge = NS_BALL_SIZE * 0.5;
        var near = Math.max(0, Math.min(1, (dist - ballEdge) / Math.max(1, fadeFrom - ballEdge)));
        strip.el.style.opacity = String((t < 0.9 ? 0.92 : Math.max(0, (1 - t) / 0.1) * 0.92) * near);
        return t >= 1 || dist <= ballEdge + 2;
      }

      function dropStrip(strip) {
        if (strip.el && strip.el.parentNode) strip.el.parentNode.removeChild(strip.el);
      }

      function tick() {
        if (settled) return;
        var time = now();
        last = time;
        if (phase === 'forming') {
          if (!reduced) {
            if (!formed && time - spawnAt >= NS_EMIT_MS && strands.length < NS_MAX_FILAMENTS) {
              spawnAt = time;
              spawnStrip();
            }
            for (var i = strands.length - 1; i >= 0; i -= 1) {
              var strip = strands[i];
              if (paintStrip(strip, time)) {
                dropStrip(strip);
                strands.splice(i, 1);
                arrived += 1;
              }
            }
            if (!swirlOn && arrived > 0) {
              swirlOn = true;
              ball.setAttribute('data-ns-swirl', 'on');
            }
          }
          var growth = reduced ? 1 : Math.min(1, 0.45 + arrived / 6 * 0.55);
          ball.style.transform = 'scale(' + growth.toFixed(3) + ')';
          if (!reduced) ball.style.opacity = String(0.35 + Math.min(0.65, arrived * 0.12));
          if (!reduced && pointer) {
            ballAt.x += (pointer.x - ballAt.x) * 0.35;
            ballAt.y += (pointer.y - ballAt.y) * 0.35;
            ball.style.left = ballAt.x + 'px';
            ball.style.top = ballAt.y + 'px';
          }
          if (!formed && (arrived >= 4 || time - startAt >= NS_FORM_MS)) {
            formed = true;
            ball.style.transform = 'scale(1)';
            ball.style.opacity = '1';
          }
          requestTick(tick);
          return;
        }
        if (phase === 'returning') {
          var rt = Math.min(1, (time - retStart) / NS_RETURN_MS);
          var re = 1 - Math.pow(1 - rt, 2.2);
          ballAt.x = retFrom.x + (home.x - retFrom.x) * re;
          ballAt.y = retFrom.y + (home.y - retFrom.y) * re;
          ball.style.left = ballAt.x + 'px';
          ball.style.top = ballAt.y + 'px';
          ball.style.transform = 'scale(' + (1 - 0.35 * re).toFixed(3) + ')';
          if (rt >= 1) {
            phase = 'dyeing';
            ball.style.opacity = '0';
            burstRays(ballAt);
            dyeAt = time;
            startDye();
          } else {
            requestTick(tick);
          }
          return;
        }
        if (phase === 'dyeing') {
          var dt = time - dyeAt;
          var dye = Math.max(0, 1 - Math.max(0, dt - NS_DYE_MS) / NS_DYE_FADE_MS);
          if (dyeNode) dyeNode.style.opacity = String(dye * 0.9);
          if (dt >= NS_DYE_MS + NS_DYE_FADE_MS) finish('dyed');
          else requestTick(tick);
        }
      }

      function burstRays(at) {
        rays = docRef.createElement('div');
        rays.className = 'dsh-ns-rays';
        for (var i = 0; i < NS_RAY_COUNT; i += 1) {
          var ray = docRef.createElement('div');
          ray.className = 'dsh-ns-ray';
          ray.style.transform = 'rotate(' + (i * (360 / NS_RAY_COUNT)) + 'deg)';
          ray.style.animationDelay = (i % 3) * 18 + 'ms';
          rays.appendChild(ray);
        }
        rays.style.left = at.x + 'px';
        rays.style.top = at.y + 'px';
        root.appendChild(rays);
        schedule(function () {
          if (rays && rays.parentNode) rays.parentNode.removeChild(rays);
          rays = null;
        }, 360);
      }

      function startDye() {
        dyeNode = docRef.createElement('div');
        dyeNode.className = 'dsh-ns-dye';
        dyeNode.style.left = rect.left - 4 + 'px';
        dyeNode.style.top = rect.top - 4 + 'px';
        dyeNode.style.width = rect.width + 8 + 'px';
        dyeNode.style.height = rect.height + 8 + 'px';
        dyeNode.style.opacity = '0';
        root.appendChild(dyeNode);
        request(function () { if (dyeNode) dyeNode.style.opacity = '0.9'; });
      }

      function cleanStrands() {
        for (var i = 0; i < strands.length; i += 1) dropStrip(strands[i]);
        strands.length = 0;
      }

      function finish(mode) {
        if (ended) return;
        ended = true;
        settled = true;
        cleanStrands();
        if (root.parentNode) root.parentNode.removeChild(root);
        if (typeof options.onEnd === 'function') options.onEnd(mode);
      }

      function stopTimers() { /* 仅 rAF，结束时已 natural stop */ }

      var frame = requestTick(tick);

      return {
        isFormed: function () { return formed && !settled; },
        hasFormed: function () { return formed; },
        move: function (x, y) {
          if (settled) return;
          var nx = Number(x);
          var ny = Number(y);
          var clamped = nsClampPoint(nx, ny, view, pointer);
          var atEdge = clamped.x !== nx || clamped.y !== ny;
          if (atEdge && phase === 'forming' && formed) {
            pointer = clamped;
            finish('absorb');
            return;
          }
          pointer = clamped;
          if (atEdge && phase === 'forming' && !formed) {
            ballAt.x = clamped.x;
            ballAt.y = clamped.y;
          }
        },
        release: function () {
          if (settled || phase !== 'forming') return;
          if (!formed) { finish('absorbed'); return; }
          cleanStrands();
          phase = 'returning';
          retFrom = { x: ballAt.x, y: ballAt.y };
          retStart = now();
          requestTick(tick);
        },
        abort: function () {
          if (settled) return;
          finish('aborted');
        },
        dispose: function () { if (!settled) finish('disposed'); },
        _frame: frame
      };
    }

    function newSessionPressController(button, opts) {
      var options = opts || {};
      var doc = options.document || (typeof document !== 'undefined' ? document : null);
      var win = typeof window !== 'undefined' ? window : null;
      var nowFn = options.now || function () {
        return (typeof performance !== 'undefined' && performance && typeof performance.now === 'function') ? performance.now() : Date.now();
      };
      var setT = options.setTimeout || function (fn, ms) { return setTimeout(fn, ms); };
      var clearT = options.clearTimeout || function (id) { if (id !== null) clearTimeout(id); return null; };
      var lightFn = options.light || newSessionLight;
      var view = options.view || {
        width: (win && win.innerWidth) || 0,
        height: (win && win.innerHeight) || 0
      };
      var down = false, aborted = false;
      var pointerId = null, startAt = 0, startX = 0, startY = 0;
      var light = null;
      var prevLight = null;
      var swallow = null;
      var restoreTimer = null;
      var guard = null;

      /** 按住时把按钮里的光「抽走」：只淡掉渐变与流光层，不动颜色/图标。 */
      function drainColor() {
        if (button && button.setAttribute) button.setAttribute('data-ns-drain', 'true');
      }

      function restoreColor() {
        if (button && button.removeAttribute) button.removeAttribute('data-ns-drain');
        try {
          button.style.filter = '';
          button.style.transition = '';
        } catch (error) {}
        if (restoreTimer !== null) { restoreTimer = clearT(restoreTimer); restoreTimer = null; }
      }

      function interactive() {
        return !(button.disabled === true || button.getAttribute('aria-disabled') === 'true' || button.getAttribute('aria-busy') === 'true');
      }

      function settle(mode) {
        down = false;
        pointerId = null;
        restoreColor();
        if (guard !== null) { guard = clearT(guard); guard = null; }
        if (light) {
          var current = light;
          light = null;
          prevLight = current;
          try {
            if (mode === 'abort') current.abort(); else current.release();
          } catch (error) {}
        }
      }

      function armSwallow() {
        if (!doc || typeof swallowClickOn !== 'function') return;
        if (swallow) { try { swallow(); } catch (error) {} }
        swallow = swallowClickOn(doc, button, NS_SWALLOW_MS);
      }

      function onPointerDown(event) {
        if (aborted) return;
        if (event && event.button !== undefined && event.button !== 0) return;
        if (down) settle('abort');
        if (prevLight) { try { prevLight.abort(); } catch (error) {} prevLight = null; }
        if (light) { try { light.abort(); } catch (error) {} light = null; }
        drainColor();
        var pid = event && event.pointerId;
        pointerId = pid === undefined ? null : pid;
        down = true;
        startAt = nowFn();
        startX = event && typeof event.clientX === 'number' ? event.clientX : 0;
        startY = event && typeof event.clientY === 'number' ? event.clientY : 0;
        var created = null;
        created = lightFn(button, {
          document: doc,
          view: view,
          x: event ? event.clientX : undefined,
          y: event ? event.clientY : undefined,
          onEnd: function (mode) {
            if (light === created) light = null;
            if (mode === 'dyed') applyDye();
          }
        });
        light = created;
        prevLight = null;
        if (guard !== null) { guard = clearT(guard); guard = null; }
        guard = setT(function () {
          guard = null;
          if (down) settle('release');
        }, 30000);
        if (button && typeof button.setPointerCapture === 'function' && pid !== null) {
          try { button.setPointerCapture(pid); } catch (error) {}
        }
      }

      function onPointerMove(event) {
        if (!down) return;
        var pid = event && event.pointerId;
        if (pointerId !== null && pid !== undefined && pid !== pointerId) return;
        if (event && event.buttons === 0) { settle('release'); armSwallow(); return; }
        if (!light) return;
        var vw = view.width || 0;
        var vh = view.height || 0;
        if (event && typeof event.clientX === 'number' && vw > 0 && vh > 0) {
          if (event.clientX < -2 || event.clientY < -2 || event.clientX > vw + 2 || event.clientY > vh + 2) {
            if (light.isFormed()) { settle('release'); armSwallow(); }
            return;
          }
        }
        if (event && typeof event.clientX === 'number') light.move(event.clientX, event.clientY);
      }

      function onPointerUp(event) {
        var pid = event && event.pointerId;
        if (pointerId !== null && pid !== undefined && pid !== pointerId) return;
        if (!down) {
          /* 丸子可能已经自己走完了；这次松手仍然要吞 click，避免误开新会话 */
          if (startAt) {
            var late = nowFn() - startAt;
            if (late >= NS_TAP_MS) armSwallow();
          }
          startAt = 0;
          return;
        }
        var elapsed = nowFn() - startAt;
        var moved = Math.hypot(
          (event && typeof event.clientX === 'number' ? event.clientX : startX) - startX,
          (event && typeof event.clientY === 'number' ? event.clientY : startY) - startY
        );
        var verdict = sendPressDecision(elapsed, { interactive: interactive(), reducedMotion: prefersReducedMotion() });
        startAt = 0;
        if (verdict === 'send' && moved < 10) {
          settle('release');
          return;
        }
        settle('release');
        armSwallow();
      }

      function onPointerOut(event) {
        if (!down || !event || !light) return;
        if (event.relatedTarget === null && light.isFormed()) settle('release');
      }

      function onPointerCancel() {
        settle('abort');
      }

      function onLostCapture() {
        if (!down) return;
        settle('release');
      }

      function onWindowBlur() {
        if (!down) return;
        settle('abort');
      }

      function onVisibility() {
        var state = doc && doc.visibilityState;
        if (state === 'hidden' && down) settle('abort');
      }

      function attach() {
        if (!button || typeof button.addEventListener !== 'function') return;
        try { button.setAttribute('data-ns-idle', 'true'); } catch (error) {}
        button.addEventListener('pointerdown', onPointerDown);
        button.addEventListener('pointerup', onPointerUp);
        button.addEventListener('pointercancel', onPointerCancel);
        button.addEventListener('pointerout', onPointerOut);
        button.addEventListener('lostpointercapture', onLostCapture);
        if (doc && typeof doc.addEventListener === 'function') {
          doc.addEventListener('pointermove', onPointerMove, true);
          doc.addEventListener('pointerup', onPointerUp, true);
          doc.addEventListener('pointercancel', onPointerCancel, true);
          doc.addEventListener('visibilitychange', onVisibility);
        }
        if (win && typeof win.addEventListener === 'function') {
          win.addEventListener('pointerup', onPointerUp, true);
          win.addEventListener('pointercancel', onPointerCancel, true);
          win.addEventListener('blur', onWindowBlur);
        }
      }

      function dispose() {
        aborted = true;
        restoreColor();
        settle('abort');
        if (swallow) { try { swallow(); } catch (error) {} swallow = null; }
        if (button && button.removeAttribute) {
          button.removeAttribute('data-ns-idle');
          button.removeAttribute('data-ns-drain');
          button.removeAttribute('data-ns-open');
        }
        if (button && typeof button.removeEventListener === 'function') {
          button.removeEventListener('pointerdown', onPointerDown);
          button.removeEventListener('pointerup', onPointerUp);
          button.removeEventListener('pointercancel', onPointerCancel);
          button.removeEventListener('pointerout', onPointerOut);
          button.removeEventListener('lostpointercapture', onLostCapture);
        }
        if (doc && typeof doc.removeEventListener === 'function') {
          doc.removeEventListener('pointermove', onPointerMove, true);
          doc.removeEventListener('pointerup', onPointerUp, true);
          doc.removeEventListener('pointercancel', onPointerCancel, true);
          doc.removeEventListener('visibilitychange', onVisibility);
        }
        if (win && typeof win.removeEventListener === 'function') {
          win.removeEventListener('pointerup', onPointerUp, true);
          win.removeEventListener('pointercancel', onPointerCancel, true);
          win.removeEventListener('blur', onWindowBlur);
        }
      }

      return {
        attach: attach,
        dispose: dispose,
        isCharging: function () { return down; },
        isFormed: function () { return !!(light && light.isFormed()); }
      };
    }

    function installNewSessionFx(ctx) {
      if (typeof document === 'undefined' || !document.body) return;
      var button = null;
      var ctl = null;
      var scheduled = false;

      function step() {
        scheduled = false;
        var live = pickNewSessionButton(document);
        if (live !== button) {
          if (ctl) { try { ctl.dispose(); } catch (error) { /* 忽略 */ } ctl = null; }
          button = live;
          if (live) { ctl = newSessionPressController(live); ctl.attach(); }
        }
      }

      function schedule() {
        if (scheduled) return;
        scheduled = true;
        setTimeout(step, 160);
      }

      function onMutations(records) {
        for (var i = 0; i < records.length; i++) {
          var record = records[i];
          var target = record && record.target;
          if (target && typeof target.closest === 'function' && target.closest('[data-ns-overlay]')) continue;
          schedule();
          return;
        }
      }

      sweepNsOrphans(null);
      var observer = null;
      if (typeof MutationObserver === 'function') {
        observer = new MutationObserver(onMutations);
        observer.observe(document.body, { childList: true, subtree: true });
      }
      step();

      ctx.effect(function () {
        return function () {
          if (observer) { try { observer.disconnect(); } catch (error) { /* 忽略 */ } observer = null; }
          if (ctl) { try { ctl.dispose(); } catch (error) { /* 忽略 */ } ctl = null; }
          button = null;
        };
      }, 'agent-team-toggle: new session fx');
    }

    function apply(ctx) {
      installStyles(ctx);
      var sendFx = installSendEffects(ctx);
      installAuxEffects(ctx, sendFx);
      installNewSessionFx(ctx);

      /* 字典：拿不到 locale 服务也不致命，组件会退回本地字符串 */
      try {
        if (ctx.locale && typeof ctx.locale.register === 'function') {
          ctx.effect(function () {
            return ctx.locale.register(NS, { zh: ZH, en: EN });
          }, 'agent-team-toggle: dictionaries');
        }
      } catch (error) {
        try { console.error('[' + PACKAGE_ID + '] 字典注册失败，界面会退回内置中文：', error); } catch (ignored) { /* 忽略 */ }
      }

      /* 工具行开关：order 30 → 识图左边 */
      try {
        ctx.effect(function () {
          return ctx.slots.inject(SLOT_NAME, function () {
            return ctx.slots.register({
              name: SLOT_NAME,
              id: ENTRY_ID,
              order: ENTRY_ORDER,
              locale: NS,
              label: function () { return 'Agent team'; },
              inject: function (sessionId) {
                return {
                  selectAgentTeam: function (enabled) {
                    return ctx.remote.agentTeams.setEnabled(sessionId, enabled);
                  }
                };
              }
            }, AgentTeamToggle);
          });
        }, 'agent-team-toggle: composer entry');
      } catch (error) {
        try { console.error('[' + PACKAGE_ID + '] 插槽注册失败，开关不会出现：', error); } catch (ignored) { /* 忽略 */ }
      }
    }

    exports.apply = apply;
    exports.inject = inject;
    /* 离线测试接缝（纯函数 / 组件 / 选择器），运行时无副作用。 */
    exports.__internals = {
      SLOT_NAME: SLOT_NAME,
      NEW_SESSION_FX_CSS: NEW_SESSION_FX_CSS,
      NS_EMIT_MS: NS_EMIT_MS,
      NS_FLY_MS: NS_FLY_MS,
      NS_ARRIVE_MS: NS_ARRIVE_MS,
      NS_MAX_FILAMENTS: NS_MAX_FILAMENTS,
      NS_TILT: NS_TILT,
      NS_BALL_SIZE: NS_BALL_SIZE,
      NS_RING_R: NS_RING_R,
      NS_FORM_MS: NS_FORM_MS,
      NS_LONG_PRESS_MS: NS_LONG_PRESS_MS,
      NS_TAP_MS: NS_TAP_MS,
      NS_SWALLOW_MS: NS_SWALLOW_MS,
      NS_ABORT_MS: NS_ABORT_MS,
      NS_OPEN_MS: NS_OPEN_MS,
      NS_RETURN_MS: NS_RETURN_MS,
      NS_DYE_MS: NS_DYE_MS,
      NS_DYE_FADE_MS: NS_DYE_FADE_MS,
      NS_SHOT_MIN: NS_SHOT_MIN,
      NS_SHOT_MAX: NS_SHOT_MAX,
      NS_FAN_SPREAD: NS_FAN_SPREAD,
      NS_FAN_BASE: NS_FAN_BASE,
      NS_FAN_GAIN: NS_FAN_GAIN,
      NS_STRIP_LEN: NS_STRIP_LEN,
      NS_STRIP_THICK: NS_STRIP_THICK,
      NS_RAY_COUNT: NS_RAY_COUNT,
      nsRand: nsRand,
      nsClampPoint: nsClampPoint,
      nsShotPath: nsShotPath,
      nsPathAngle: nsPathAngle,
      nsOrbitPoint: nsOrbitPoint,
      nsFanPoint: nsFanPoint,
      nsFanAngle: nsFanAngle,
      nsFanControl: nsFanControl,
      newSessionLight: newSessionLight,
      newSessionPressController: newSessionPressController,
      installNewSessionFx: installNewSessionFx,
      pickNewSessionButton: pickNewSessionButton,
      sweepNsOrphans: sweepNsOrphans,

      ENTRY_ID: ENTRY_ID,
      ENTRY_ORDER: ENTRY_ORDER,
      NS: NS,
      CSS: CSS,
      ZH: ZH,
      EN: EN,
      interpolate: interpolate,
      component: AgentTeamToggle,
      /* 新动画的纯函数接缝 */
      LONG_PRESS_MS: LONG_PRESS_MS,
      CLICK_MAX_MS: CLICK_MAX_MS,
      MAX_SHAKE_PX: MAX_SHAKE_PX,
      MAX_SHAKE_DEG: MAX_SHAKE_DEG,
      MAX_CHARGE_SCALE: MAX_CHARGE_SCALE,
      FLY_MS: FLY_MS,
      MERGE_MS: MERGE_MS,
      ASSEMBLE_HOLD_MS: ASSEMBLE_HOLD_MS,
      chargeAmount: chargeAmount,
      chargeScale: chargeScale,
      shakeOffset: shakeOffset,
      pressDecision: pressDecision,
      pressZone: pressZone,
      zoneHas: zoneHas,
      SEND_FX_CSS: SEND_FX_CSS,
      SEND_LONG_PRESS_MS: SEND_LONG_PRESS_MS,
      SEND_TAP_MS: SEND_TAP_MS,
      sendPressDecision: sendPressDecision,
      composerTouched: composerTouched,
      /* 发送按钮碎片：胶囊窗口模型 / 重叠 / 径向 / 封口块 */
      SEND_SLICE_COLS: SEND_SLICE_COLS,
      SEND_SLICE_ROWS: SEND_SLICE_ROWS,
      SEND_SLICE_OVERLAP: SEND_SLICE_OVERLAP,
      SEND_FLY_MS: SEND_FLY_MS,
      SEND_SPIN_MAX_DEG: SEND_SPIN_MAX_DEG,
      SEND_PILL_RADIUS: SEND_PILL_RADIUS,
      SEND_PILL_GRADIENT: SEND_PILL_GRADIENT,
      SEND_PILL_GRADIENT_HOVER: SEND_PILL_GRADIENT_HOVER,
      SEND_EDGE_MARGIN: SEND_EDGE_MARGIN,
      SEND_BOUNCE: SEND_BOUNCE,
      /* 新会话按钮：捻光成丸 */
      swallowClickOn: swallowClickOn,
      /* 炸开手感（1.3.0）：两段速度 / 落点停顿 / 拉伸 / 错帧 / 归位 / 淡出 */
      SEND_MERGE_MS: SEND_MERGE_MS,
      SEND_STRETCH: SEND_STRETCH,
      SEND_STRETCH_MS: SEND_STRETCH_MS,
      SEND_FAR_ALPHA: SEND_FAR_ALPHA,
      SEND_STAGGER_MS: SEND_STAGGER_MS,
      SEND_SEAL_MS: SEND_SEAL_MS,
      SEND_SEAL_PULSE: SEND_SEAL_PULSE,
      SEND_HOLD_BREATH: SEND_HOLD_BREATH,
      SEND_FADE_MS: SEND_FADE_MS,
      bounceAtEdge: bounceAtEdge,
      sliceSendWindows: sliceSendWindows,
      createSendShardNode: createSendShardNode,
      sendShardVector: sendShardVector,
      createSendSealNode: createSendSealNode,
      swapSendSeal: swapSendSeal,
      isSendPrimary: isSendPrimary,
      insideComposer: insideComposer,
      sendInteractive: sendInteractive,
      /* 审批卡（允许一次 / 拒绝） */
      effectTone: effectTone,
      insideApproval: insideApproval,
      isRejectButton: isRejectButton,
      DANGER_PILL_GRADIENT: DANGER_PILL_GRADIENT,
      SEND_DANGER_CSS: SEND_DANGER_CSS,
      HOLD_SWALLOW_MS: HOLD_SWALLOW_MS,
      sendPressController: sendPressController,
      bindSendButtonHandlers: bindSendButtonHandlers,
      pickSendButtons: pickSendButtons,
      /* + 按钮（添加文件/命令）同款特效 */
      AUX_PILL_GRADIENT: AUX_PILL_GRADIENT,
      AUX_CHARGE_DELAY_MS: AUX_CHARGE_DELAY_MS,
      pickAuxButtons: pickAuxButtons,
      auxPressController: auxPressController,
      AUX_SECTORS: AUX_SECTORS,
      auxDiscRect: auxDiscRect,
      auxSectorPolygons: auxSectorPolygons,
      auxSectorVector: auxSectorVector,
      sendStopLike: sendStopLike,
      STOP_LABEL: STOP_LABEL,
      mergeAmount: mergeAmount,
      slicePill: slicePill,
      /* 开关专用的「切开的窗口」切片（发送按钮仍走 slicePill） */
      SLICE_COLS: SLICE_COLS,
      SLICE_ROWS: SLICE_ROWS,
      SLICE_OVERLAP: SLICE_OVERLAP,
      slicePillWindows: slicePillWindows,
      shardWindowStyle: shardWindowStyle,
      shardOffset: shardOffset,
      shardTransform: shardTransform,
      stepShard: stepShard,
      autoEnabled: autoEnabled,
      /* 无缝合体 / 不闪的纯函数接缝 */
      PILL_GRADIENT: PILL_GRADIENT,
      SHIMMER_ANIMATION: SHIMMER_ANIMATION,
      BREATHE_ANIMATION: BREATHE_ANIMATION,
      SHIMMER_PERIOD_MS: SHIMMER_PERIOD_MS,
      BREATHE_PERIOD_MS: BREATHE_PERIOD_MS,
      CHARGE_DELAY_MS: CHARGE_DELAY_MS,
      SEAL_RADIUS: SEAL_RADIUS,
      SEAL_FADE_MS: SEAL_FADE_MS,
      sealRect: sealRect,
      mergeEnds: mergeEnds,
      mergeFrame: mergeFrame,
      createSealNode: createSealNode,
      canStartCharge: canStartCharge,
      shouldChargeSwitch: shouldChargeSwitch,
      insidePill: insidePill,
      decorationFrame: decorationFrame,
      animationPhaseDelay: animationPhaseDelay
    };

    return module.exports;
  }
});
