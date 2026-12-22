// The CSV tool is a prebuilt React bundle that mounts itself into #root on first load.
export async function mount(container) {
  container.innerHTML = '<div class="iframe-wrapper"><div id="root"></div></div>';
  await import("./assets/index-Dp-GlWbG.js");
}
