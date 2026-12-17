// 밝은 화면·어두운 화면 설정을 모든 화면에 적용합니다.
// <body> 바로 뒤에서 일반 스크립트로 읽어, 화면이 밝게 번쩍였다가 바뀌지 않게 합니다.
(() => {
  const KEY = "hnsiteKillTheme";
  const read = () => {
    try { return localStorage.getItem(KEY) === "dark" ? "dark" : "light"; } catch { return "light"; }
  };
  const label = (button) => {
    button.textContent = document.body.dataset.theme === "dark" ? "☀ 밝은 화면으로" : "🌙 어두운 화면으로";
  };
  const apply = (theme) => {
    document.body.dataset.theme = theme;
    document.querySelectorAll("[data-theme-toggle]").forEach(label);
  };

  apply(read());

  // 전환 단추는 위 메뉴가 나중에 만들기 때문에 문서 전체에서 받는다.
  document.addEventListener("click", (event) => {
    if (!event.target.closest("[data-theme-toggle]")) return;
    const next = document.body.dataset.theme === "dark" ? "light" : "dark";
    try { localStorage.setItem(KEY, next); } catch { /* 저장이 막혀도 이번 화면에는 적용한다. */ }
    apply(next);
  });
  window.addEventListener("storage", (event) => { if (event.key === KEY) apply(read()); });
  window.hnsiteThemeLabel = label;
})();
