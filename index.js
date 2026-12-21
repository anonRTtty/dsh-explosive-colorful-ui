/**
 * dsh-explosive-colorful-ui（Explosive Colorful UI / 会爆炸的彩色UI）—— 宿主半边。
 *
 * 本包由一个早期的内部实验插件改造而来（内部条目 id 仍沿用 `agent-team-toggle`）：
 * 可见行为全在 ./client.js，宿主半边零注册、空逻辑。它存在的唯一目的，
 * 是让这个包成为 cordis 树上的一行，好让 dsh.client 的客户端 bundle
 * 被扫出来、编进 window.__DSH_BOOT__。没有宿主条目，客户端产物永远不会被加载。
 *
 * 三条纪律（沿用生态里已被事故验证过的形状）：
 *   1. apply() 绝不抛错：同步抛错会让该条目的 fiber 失败，启动审计会报
 *      「Failed to load plugins」。这里什么都不注册，所以也没有可抛的东西。
 *   2. 不声明任何宿主服务：声明一个从未被 provide 的服务会让 fiber 停在 PENDING，
 *      从而拖累整棵插件树。
 *   3. 不打日志噪音：加载成功不值得写一行日志；出问题时该看的是客户端心跳。
 */

const PACKAGE_ID = 'dsh-explosive-colorful-ui'

/**
 * @param {*} ctx 宿主 cordis 上下文（本插件不使用它的任何能力）
 */
export function apply(ctx) {
  /* 什么都不注册、什么都不打：这个包存在的唯一目的，是让它成为 cordis 树上
     的一行，好让 dsh.client 扫到 ./client.js。apply 绝不抛错（见文件头纪律 1）。 */
  void ctx
}

export default { apply }
