/* 카카오톡 확장용 일회성 이름 치환 모듈 (ujoo-kakaotalk-main/alias-replace.js)
   - 이 파일만 GitHub 저장소에서 삭제하면 오류 없이 치환 기능이 사라지고 원래대로 돌아옵니다.
   - 사용법: 카톡 팝업 창 상단 오른쪽 [≡] (줄 3개) 버튼 클릭 → 치환 (바꿀 단어 → 대체할 단어) 입력 후 [적용] */
(function () {
  if (typeof window.__ujooTalkAliasCleanup === "function") {
    try { window.__ujooTalkAliasCleanup(); } catch (_) {}
  }

  const KEY = "ujoo_talk_alias_rules_v1";
  const PANEL_ID = "ujoo-talk-alias-panel";
  const STYLE_ID = "ujoo-talk-alias-style";
  const SELECTORS = "#slt-room-title, .slt-inline-name, .slt-inline-bubble, .slt-msg-sender, .slt-msg-bubble";
  const originals = new WeakMap();
  const lastApplied = new WeakMap();

  function loadRules() {
    try {
      const arr = JSON.parse(localStorage.getItem(KEY) || "[]");
      if (!Array.isArray(arr)) return [];
      return arr
        .filter((r) => r && typeof r === "object")
        .map((r) => ({ from: String(r.from || ""), to: String(r.to || "") }));
    } catch (_) {
      return [];
    }
  }

  function saveRules(rules) {
    const clean = (Array.isArray(rules) ? rules : [])
      .map((r) => ({ from: String(r?.from || "").trim(), to: String(r?.to || "") }))
      .filter((r) => r.from);
    try { localStorage.setItem(KEY, JSON.stringify(clean)); } catch (_) {}
    return clean;
  }

  function applyText(str, rules) {
    let out = String(str ?? "");
    for (const r of rules) {
      if (!r.from) continue;
      out = out.split(r.from).join(r.to);
    }
    return out;
  }

  function applyAllInDom() {
    const rules = loadRules();
    const els = document.querySelectorAll(SELECTORS);
    for (const el of els) {
      const curText = el.textContent || "";
      if (!originals.has(el) || (lastApplied.has(el) && curText !== lastApplied.get(el))) {
        originals.set(el, curText);
      }
      const orig = originals.get(el) || "";
      const next = rules.length ? applyText(orig, rules) : orig;
      if (curText !== next) {
        el.textContent = next;
      }
      lastApplied.set(el, next);
    }
  }

  function restoreAllInDom() {
    const els = document.querySelectorAll(SELECTORS);
    for (const el of els) {
      if (originals.has(el)) {
        const orig = originals.get(el);
        if (el.textContent !== orig) el.textContent = orig;
        originals.delete(el);
        lastApplied.delete(el);
      }
    }
  }

  function injectStyle() {
    if (document.getElementById(STYLE_ID)) return;
    const st = document.createElement("style");
    st.id = STYLE_ID;
    st.textContent = `
      #${PANEL_ID} {
        position: absolute;
        inset: 0;
        z-index: 20;
        background: rgba(15, 16, 22, 0.96);
        color: #f0f1f6;
        padding: 16px;
        display: flex;
        flex-direction: column;
        gap: 12px;
        box-sizing: border-box;
        font-family: -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", "Malgun Gothic", sans-serif;
      }
      #${PANEL_ID} .uta-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        border-bottom: 1px solid #2d3040;
        padding-bottom: 10px;
      }
      #${PANEL_ID} .uta-title { font-size: 16px; font-weight: 800; }
      #${PANEL_ID} .uta-rows {
        flex: 1;
        overflow-y: auto;
        display: flex;
        flex-direction: column;
        gap: 8px;
      }
      #${PANEL_ID} .uta-row {
        display: flex;
        gap: 6px;
        align-items: center;
      }
      #${PANEL_ID} input {
        flex: 1;
        min-width: 0;
        background: #1a1c26;
        color: #f3f4f8;
        border: 1px solid #35394c;
        border-radius: 8px;
        padding: 8px 10px;
        font-size: 13px;
        outline: none;
      }
      #${PANEL_ID} .uta-btn {
        border: 1px solid #3a3f54;
        background: #262a38;
        color: #eef0f7;
        border-radius: 8px;
        padding: 7px 12px;
        font-size: 12.5px;
        font-weight: 700;
        cursor: pointer;
        white-space: nowrap;
      }
      #${PANEL_ID} .uta-btn.primary {
        background: #fee500;
        border-color: #fee500;
        color: #191919;
      }
      #${PANEL_ID} .uta-btn.danger {
        background: #3d2028;
        border-color: #8a3d50;
        color: #ffc2cf;
        padding: 7px 9px;
      }
      #${PANEL_ID} .uta-foot {
        display: flex;
        gap: 8px;
        justify-content: flex-end;
      }
      #${PANEL_ID} .uta-hint {
        font-size: 11.5px;
        color: #9ba0b5;
        line-height: 1.5;
      }
    `;
    document.head.appendChild(st);
  }

  function escAttr(s) {
    return String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function openPanel() {
    const modal = document.getElementById("ujoo-talk-modal");
    if (!modal) return;
    if (getComputedStyle(modal).position === "static") {
      modal.style.position = "relative";
    }
    document.getElementById(PANEL_ID)?.remove();

    const rules = loadRules();
    const initial = rules.length ? rules : [{ from: "", to: "" }];
    const panel = document.createElement("div");
    panel.id = PANEL_ID;
    panel.innerHTML = `
      <div class="uta-head">
        <span class="uta-title">치환 (카톡 표시 전용)</span>
        <button type="button" class="uta-btn" id="utaCloseBtn">닫기</button>
      </div>
      <div class="uta-hint">바꿀 단어 → 대체할 단어를 입력하고 [적용]을 누르세요.<br>대화 원문은 바뀌지 않고 카톡 화면 표시만 바뀝니다.</div>
      <div class="uta-rows" id="utaRows">
        ${initial.map((r) => `
          <div class="uta-row">
            <input class="uta-from" value="${escAttr(r.from)}" placeholder="바꿀 단어">
            <span>→</span>
            <input class="uta-to" value="${escAttr(r.to)}" placeholder="대체할 단어">
            <button type="button" class="uta-btn danger" data-del>✕</button>
          </div>`).join("")}
      </div>
      <div class="uta-foot">
        <button type="button" class="uta-btn" id="utaAddBtn">＋ 추가</button>
        <button type="button" class="uta-btn primary" id="utaSaveBtn">적용</button>
      </div>
    `;
    modal.appendChild(panel);

    const rowsEl = panel.querySelector("#utaRows");
    const bindDel = (btn) => btn.addEventListener("click", () => btn.closest(".uta-row")?.remove());
    rowsEl.querySelectorAll("[data-del]").forEach(bindDel);

    panel.querySelector("#utaCloseBtn").addEventListener("click", () => panel.remove());
    panel.querySelector("#utaAddBtn").addEventListener("click", () => {
      const row = document.createElement("div");
      row.className = "uta-row";
      row.innerHTML = `
        <input class="uta-from" value="" placeholder="바꿀 단어">
        <span>→</span>
        <input class="uta-to" value="" placeholder="대체할 단어">
        <button type="button" class="uta-btn danger" data-del>✕</button>`;
      bindDel(row.querySelector("[data-del]"));
      rowsEl.appendChild(row);
    });
    panel.querySelector("#utaSaveBtn").addEventListener("click", () => {
      const list = [];
      rowsEl.querySelectorAll(".uta-row").forEach((row) => {
        list.push({
          from: row.querySelector(".uta-from")?.value || "",
          to: row.querySelector(".uta-to")?.value || ""
        });
      });
      const saved = saveRules(list);
      applyAllInDom();
      panel.remove();
      if (typeof toast === "function") toast(`카톡 치환 규칙 ${saved.length}개 적용했어요.`);
    });
  }

  function hookMenuIcon() {
    const right = document.querySelector("#ujoo-talk-modal .slt-kh-right");
    if (!right || right.dataset.utaHooked === "1") return;
    const svgs = right.querySelectorAll("svg");
    const menuSvg = svgs[svgs.length - 1]; // 상단 오른쪽 줄 3개 아이콘
    if (!menuSvg) return;
    right.dataset.utaHooked = "1";
    menuSvg.style.cursor = "pointer";
    menuSvg.setAttribute("title", "이름 치환 설정");
    menuSvg.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      openPanel();
    });
  }

  injectStyle();
  applyAllInDom();
  hookMenuIcon();

  const timer = setInterval(() => {
    hookMenuIcon();
    applyAllInDom();
  }, 450);

  function cleanup() {
    clearInterval(timer);
    restoreAllInDom();
    document.getElementById(PANEL_ID)?.remove();
    document.getElementById(STYLE_ID)?.remove();
    const right = document.querySelector("#ujoo-talk-modal .slt-kh-right");
    if (right) delete right.dataset.utaHooked;
    if (window.__ujooTalkAliasCleanup === cleanup) {
      delete window.__ujooTalkAliasCleanup;
    }
  }

  window.__ujooTalkAliasCleanup = cleanup;
  console.log("[UjooTalkAlias] 카톡 이름 치환 로드 완료");
})();
