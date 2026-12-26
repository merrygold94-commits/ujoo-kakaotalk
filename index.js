(function () {
  if (typeof window.__ujooTalkCleanup === "function") {
    try { window.__ujooTalkCleanup(); } catch (_) {}
  }

  const READ_COUNT_PREFIX = "ujoo_talk_read_v1_";
  let queuedMessages = [];
  let activeRoomKey = "";
  let lastReadCount = 0;
  let cachedCharAvatarUrl = "";
  let cachedCharName = "";

  // ---------------------------------------------------------
  // 1) 유틸 / 캐릭터명 / 아바타 / 범용 날짜·시간 파싱
  // ---------------------------------------------------------
  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function decodeEntitiesDeep(str) {
    let out = String(str || "");
    for (let i = 0; i < 3; i++) {
      const next = out
        .replace(/&quot;/g, '"')
        .replace(/&#39;|&apos;/g, "'")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&amp;/g, "&");
      if (next === out) break;
      out = next;
    }
    return out;
  }

  function isChatViewOpen() {
    const hasOpenModal = Array.from(document.querySelectorAll(".modalfoot")).some(
      (el) => el.offsetParent !== null
    );
    return Boolean(document.getElementById("composer")) && !hasOpenModal;
  }

  function detectCharacterName() {
    try {
      if (typeof db !== "undefined" && Array.isArray(db.characters) && typeof selectedChar !== "undefined" && selectedChar) {
        const ch = db.characters.find((x) => x.id === selectedChar);
        if (ch && ch.name) return String(ch.name).trim();
      }
    } catch (_) {}

    try {
      const headName = document.querySelector(".chathead .grow b, .chathead b");
      if (headName && headName.textContent.trim()) {
        return headName.textContent.trim();
      }
    } catch (_) {}

    try {
      const blacklist = /^(우주|챗|우주챗|캐릭터|프리셋|연결|로어북|페르소나|정규식|확장|<|≡|‹)$/;
      const cands = Array.from(document.querySelectorAll("header *, div, span, h1, h2, h3, strong")).filter((el) => {
        if (el.children.length > 0) return false;
        if (el.closest("#ujoo-talk-overlay, #ujoo-talk-btn, textarea, button")) return false;
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) return false;
        return r.top >= 0 && r.top <= 420 && r.left >= 28 && r.left <= window.innerWidth * 0.72;
      });
      for (const el of cands) {
        const t = (el.textContent || "").trim();
        if (!t || t.length < 1 || t.length > 24) continue;
        if (blacklist.test(t)) continue;
        return t;
      }
    } catch (_) {}
    return "상대방";
  }

  function scanAvatarFromDom() {
    try {
      const name = detectCharacterName();
      if (name !== cachedCharName) {
        cachedCharName = name;
        cachedCharAvatarUrl = "";
      }

      // 1) 우주챗 DB에서 현재 캐릭터 대표 이미지를 직접 참조 (페르소나 이미지 혼입 방지)
      if (
        typeof db !== "undefined" &&
        Array.isArray(db.characters) &&
        typeof selectedChar !== "undefined" &&
        selectedChar
      ) {
        const ch = db.characters.find((x) => x.id === selectedChar);
        if (ch && ch.image) {
          cachedCharAvatarUrl = String(ch.image);
          return cachedCharAvatarUrl;
        }
      }

      // 2) Fallback: 캐릭터 턴(.character-turn) 내부 아바타만 검색 (.user-turn 제외)
      const imgs = Array.from(document.querySelectorAll(".character-turn .turn-avatar img")).filter((img) => {
        if (img.closest("#ujoo-talk-overlay, .slt-inline-card, .user-turn, .user-identity")) return false;
        const src = img.currentSrc || img.src || "";
        if (!src || src.startsWith("data:image/svg")) return false;
        const r = img.getBoundingClientRect();
        return r.width >= 20 && r.width <= 80 && r.height >= 20 && r.height <= 80;
      });
      if (imgs.length > 0) {
        cachedCharAvatarUrl = imgs[imgs.length - 1].currentSrc || imgs[imgs.length - 1].src;
      }
    } catch (_) {}
    return cachedCharAvatarUrl;
  }

  function renderAvatarHtml(sender, avatarClass) {
    const isMainChar =
      sender !== "나" &&
      (!cachedCharName ||
        cachedCharName === "상대방" ||
        sender.includes(cachedCharName) ||
        cachedCharName.includes(sender));
    if (isMainChar && cachedCharAvatarUrl) {
      return `<div class="${avatarClass}"><img src="${escapeHtml(cachedCharAvatarUrl)}" alt="${escapeHtml(sender)}" /></div>`;
    }
    return `<div class="${avatarClass}">${escapeHtml(sender.charAt(0))}</div>`;
  }

  function getRoomKey() {
    return READ_COUNT_PREFIX + encodeURIComponent(`${location.pathname}${location.search}::${detectCharacterName()}`);
  }

  function loadSavedReadCount(key) {
    try {
      const n = parseInt(localStorage.getItem(key) || "0", 10);
      return Number.isNaN(n) ? 0 : Math.max(0, n);
    } catch (_) { return 0; }
  }

  function saveReadCount(key, count) {
    try { localStorage.setItem(key, String(Math.max(0, count))); } catch (_) {}
  }

  function syncRoomState() {
    const key = getRoomKey();
    if (key !== activeRoomKey) {
      activeRoomKey = key;
      queuedMessages = [];
      lastReadCount = loadSavedReadCount(activeRoomKey);
    }
  }

  function format24ToKorean(hh, mm) {
    const h = parseInt(hh, 10);
    if (Number.isNaN(h) || h < 0 || h > 23) return `${hh}:${mm}`;
    const ampm = h < 12 ? "오전" : "오후";
    const hour12 = h % 12 === 0 ? 12 : h % 12;
    return `${ampm} ${hour12}:${mm}`;
  }

  function normalizeDateLabel(raw) {
    if (!raw) return "";
    const s = decodeEntitiesDeep(raw).trim();
    const krFull = s.match(/(\d{4})\s*년\s*(\d{1,2})\s*월\s*(\d{1,2})\s*일(?:\s*([월화수목금토일])요일?)?/);
    if (krFull) {
      const y = Number(krFull[1]);
      const m = Number(krFull[2]);
      const d = Number(krFull[3]);
      let weekday = krFull[4] ? `${krFull[4]}요일` : "";
      if (!weekday) {
        const dt = new Date(y, m - 1, d);
        if (!Number.isNaN(dt.getTime())) {
          weekday = ["일요일", "월요일", "화요일", "수요일", "목요일", "금요일", "토요일"][dt.getDay()];
        }
      }
      return `${y}년 ${m}월 ${d}일 ${weekday}`.trim();
    }
    const krShort = s.match(/(\d{1,2})\s*월\s*(\d{1,2})\s*일(?:\s*([월화수목금토일]요일))?/);
    if (krShort) {
      const m = Number(krShort[1]);
      const d = Number(krShort[2]);
      const wd = krShort[3] ? ` ${krShort[3]}` : "";
      return `${m}월 ${d}일${wd}`;
    }
    const iso = s.match(/(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
    if (iso) {
      return normalizeDateLabel(`${iso[1]}년 ${iso[2]}월 ${iso[3]}일`);
    }
    return s;
  }

  function normalizeTimeLabel(raw) {
    if (!raw) return "";
    const s = decodeEntitiesDeep(raw).trim();
    const ampm = s.match(/(오전|오후)\s*(\d{1,2})\s*[:：]\s*(\d{2})/);
    if (ampm) return `${ampm[1]} ${parseInt(ampm[2], 10)}:${ampm[3]}`;
    const h24 = s.match(/\b([01]?\d|2[0-3])\s*[:：]\s*([0-5]\d)\b/);
    if (h24) return format24ToKorean(h24[1], h24[2]);
    return "";
  }

  function extractStoryDateFromText(rawText) {
    if (!rawText) return "";
    const text = decodeEntitiesDeep(rawText);

    // 1) 라벨형 (📅 날짜=, 날짜:, date=)
    const labeled = text.match(/(?:📅\s*)?(?:날짜|date|day)\s*[:：=]\s*["']?([^"'\n<]+)["']?/i);
    if (labeled) {
      const norm = normalizeDateLabel(labeled[1]);
      if (norm) return norm;
    }
    // 2) 한국어 전체 날짜 (YYYY년 M월 D일 요일)
    const krFull = text.match(/(\d{4}\s*년\s*\d{1,2}\s*월\s*\d{1,2}\s*일(?:\s*[월화수목금토일]요일)?)/);
    if (krFull) return normalizeDateLabel(krFull[1]);
    // 3) ISO 날짜
    const iso = text.match(/\b(\d{4}[-/.]\d{1,2}[-/.]\d{1,2})\b/);
    if (iso) return normalizeDateLabel(iso[1]);
    // 4) 일반 "M월 D일 요일" (위젯이 HTML/iframe으로 변환돼도 매칭)
    const krShortWeekday = text.match(/(\d{1,2}\s*월\s*\d{1,2}\s*일\s*[월화수목금토일]요일)/);
    if (krShortWeekday) return normalizeDateLabel(krShortWeekday[1]);
    // 5) 키-값 내 날짜 패턴 (키 이름 무관)
    const kvDate = text.match(/[a-zA-Z0-9_-]+\s*=\s*["']([^"'\n<]+)["']/gm);
    if (kvDate) {
      for (const line of kvDate) {
        const m = line.match(/=\s*["']([^"']+)["']/);
        if (!m) continue;
        const val = m[1].trim();
        if (/^\d{1,2}\s*월\s*\d{1,2}\s*일(?:\s*[월화수목금토일]요일)?$/.test(val)) {
          return normalizeDateLabel(val);
        }
      }
    }
    return "";
  }

  function extractStoryTimeFromText(rawText) {
    if (!rawText) return "";
    const text = decodeEntitiesDeep(rawText);

    // 1) 라벨형 (⏰ 시간=, 시간:, time=)
    const labeled = text.match(/(?:⏰\s*)?(?:시간|time)\s*[:：=]\s*["']?([^"'\n<]+)["']?/i);
    if (labeled) {
      const norm = normalizeTimeLabel(labeled[1]);
      if (norm) return norm;
    }
    // 2) 오전/오후 H:MM
    const ampmInline = text.match(/\b(오전|오후)\s*(\d{1,2}):(\d{2})\b/);
    if (ampmInline) return `${ampmInline[1]} ${parseInt(ampmInline[2], 10)}:${ampmInline[3]}`;
    // 3) 키-값 내 시각 패턴 (c="16:45" 등)
    const kvLines = text.match(/[a-zA-Z0-9_-]+\s*=\s*["']([^"'\n<]+)["']/gm);
    if (kvLines) {
      for (const line of kvLines) {
        const m = line.match(/=\s*["']([^"']+)["']/);
        if (!m) continue;
        const val = m[1].trim();
        if (/^(?:[01]?\d|2[0-3]):[0-5]\d$/.test(val)) {
          return normalizeTimeLabel(val);
        }
      }
    }
    // 4) 따옴표나 = 없이 단독으로 남은 24시간제 시각 (16:45 등)
    const h24All = text.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/g);
    if (h24All && h24All.length) {
      return normalizeTimeLabel(h24All[h24All.length - 1]);
    }
    return "";
  }

  function parseTagAttrs(attrStr) {
    const out = {};
    if (!attrStr) return out;
    const re = /(\w+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
    let m;
    while ((m = re.exec(attrStr)) !== null) {
      out[m[1].toLowerCase()] = (m[2] ?? m[3] ?? "").trim();
    }
    return out;
  }

  // ---------------------------------------------------------
  // 2) 스타일
  // ---------------------------------------------------------
  function injectStyles() {
    if (document.getElementById("ujoo-talk-style")) return;
    const style = document.createElement("style");
    style.id = "ujoo-talk-style";
    style.textContent = `
      #ujoo-talk-btn {
        position: fixed !important;
        margin: 0 !important;
        padding: 0 !important;
        display: inline-flex !important;
        align-items: center !important;
        justify-content: center !important;
        z-index: 100 !important;
        cursor: pointer !important;
        box-sizing: border-box !important;
        transition: none !important;
      }
      #ujoo-talk-badge {
        position: absolute;
        top: -3px;
        right: -3px;
        min-width: 15px;
        height: 15px;
        padding: 0 4px;
        border-radius: 99px;
        background: #ff4d4f;
        color: #fff;
        font-size: 9.5px;
        font-weight: 800;
        line-height: 15px;
        text-align: center;
        display: none;
        pointer-events: none;
      }

      /* 지문 내 인라인 카드 */
      .slt-inline-card {
        margin: 12px 0;
        padding: 12px 13px;
        border-radius: 16px;
        background: #bacee0;
        box-shadow: 0 4px 16px rgba(0, 0, 0, 0.32);
        font-family: -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", "Malgun Gothic", sans-serif;
        cursor: pointer;
        transition: transform 0.12s;
      }
      .slt-inline-card:active { transform: scale(0.99); }
      .slt-inline-date {
        text-align: center;
        margin: 0 auto 8px;
        padding: 3px 10px;
        border-radius: 999px;
        background: rgba(0, 0, 0, 0.16);
        color: #fff;
        font-size: 10.5px;
        font-weight: 600;
        display: table;
      }
      .slt-inline-group { display: flex; align-items: flex-start; gap: 8px; }
      .slt-inline-group.is-me { justify-content: flex-end; }
      .slt-inline-avatar {
        width: 36px; height: 36px; border-radius: 14px;
        background: #ffffff; color: #191919; font-weight: 800; font-size: 14px;
        display: flex; align-items: center; justify-content: center; flex-shrink: 0;
        overflow: hidden; box-shadow: 0 1px 2px rgba(0,0,0,0.12);
      }
      .slt-inline-avatar img { width: 100%; height: 100%; object-fit: cover; display: block; }
      .slt-inline-col { display: flex; flex-direction: column; gap: 5px; max-width: 82%; }
      .slt-inline-name { font-size: 11.5px; font-weight: 600; color: rgba(0,0,0,0.72); margin-bottom: -1px; }
      .slt-inline-row { display: flex; align-items: flex-end; gap: 5px; }
      .slt-inline-group.is-me .slt-inline-row { flex-direction: row-reverse; }
      .slt-inline-bubble {
        padding: 8px 12px; border-radius: 14px; background: #ffffff; color: #191919;
        font-size: 13.5px; line-height: 1.42; word-break: break-word;
        box-shadow: 0 1px 1px rgba(0,0,0,0.06);
      }
      .slt-inline-group.is-me .slt-inline-bubble { background: #fee500; }
      .slt-inline-time { font-size: 10px; color: rgba(0,0,0,0.55); white-space: nowrap; flex-shrink: 0; }

      /* 카톡 팝업 창 */
      #ujoo-talk-overlay {
        position: fixed !important; inset: 0 !important; z-index: 2147483646 !important;
        background: rgba(0,0,0,0.65) !important; backdrop-filter: blur(4px) !important;
        display: none; align-items: center; justify-content: center; padding: 12px; box-sizing: border-box;
      }
      #ujoo-talk-modal {
        width: 100%; max-width: 390px; height: 84vh; max-height: 700px;
        border-radius: 22px; background: #bacee0; display: flex; flex-direction: column;
        overflow: hidden; box-shadow: 0 22px 54px rgba(0,0,0,0.75);
        font-family: -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", "Malgun Gothic", sans-serif;
      }
      .slt-kakao-header {
        display: flex; align-items: center; justify-content: space-between;
        padding: 12px 14px; background: #bacee0; color: #191919; flex-shrink: 0;
      }
      .slt-kh-left { display: flex; align-items: center; gap: 10px; min-width: 0; }
      .slt-kh-back {
        border: none; background: transparent; color: #191919; padding: 4px; cursor: pointer;
        display: flex; align-items: center; justify-content: center;
      }
      .slt-kh-title {
        font-size: 16px; font-weight: 700; color: #191919;
        white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
      }
      .slt-kh-right { display: flex; align-items: center; gap: 12px; color: #191919; opacity: 0.85; }
      .slt-modal-body {
        flex: 1; overflow-y: auto; overscroll-behavior: contain; -webkit-overflow-scrolling: touch;
        padding: 6px 12px 14px; display: flex; flex-direction: column; gap: 10px;
      }
      .slt-date-divider {
        align-self: center; margin: 4px 0; padding: 4px 12px; border-radius: 999px;
        background: rgba(0,0,0,0.16); color: #fff; font-size: 11px; font-weight: 600;
      }
      .slt-empty-notice {
        margin: auto; text-align: center; color: rgba(0,0,0,0.68); font-size: 12.5px; line-height: 1.55;
        background: rgba(255,255,255,0.45); padding: 15px 18px; border-radius: 14px;
      }
      .slt-msg-group { display: flex; align-items: flex-start; gap: 8px; }
      .slt-msg-group.is-me { justify-content: flex-end; }
      .slt-msg-avatar {
        width: 36px; height: 36px; border-radius: 14px;
        background: #ffffff; color: #191919; font-weight: 800; font-size: 14px;
        display: flex; align-items: center; justify-content: center; flex-shrink: 0;
        overflow: hidden; box-shadow: 0 1px 2px rgba(0,0,0,0.08);
      }
      .slt-msg-avatar img { width: 100%; height: 100%; object-fit: cover; display: block; }
      .slt-msg-col { display: flex; flex-direction: column; gap: 5px; max-width: 78%; }
      .slt-msg-sender { font-size: 12px; font-weight: 500; color: rgba(0,0,0,0.72); margin-bottom: -1px; }
      .slt-msg-bubble-row { display: flex; align-items: flex-end; gap: 5px; }
      .slt-msg-group.is-me .slt-msg-bubble-row { flex-direction: row-reverse; }
      .slt-msg-bubble {
        padding: 8px 12px; border-radius: 14px; background: #ffffff; color: #191919;
        font-size: 13.5px; line-height: 1.42; word-break: break-word;
        box-shadow: 0 1px 1px rgba(0,0,0,0.05);
      }
      .slt-msg-group.is-me .slt-msg-bubble { background: #fee500; }
      .slt-msg-group.is-queued .slt-msg-bubble { opacity: 0.9; border: 1.5px dashed rgba(0,0,0,0.35); }
      .slt-msg-time { font-size: 10px; color: rgba(0,0,0,0.55); white-space: nowrap; flex-shrink: 0; margin-bottom: 1px; }
      .slt-del-queue {
        border: none; background: rgba(0,0,0,0.16); color: #191919; border-radius: 50%;
        width: 17px; height: 17px; font-size: 10px; line-height: 17px; text-align: center;
        cursor: pointer; padding: 0; flex-shrink: 0;
      }
      .slt-modal-footer {
        background: #ffffff; padding: 7px 10px 10px; display: flex; flex-direction: column; gap: 6px; flex-shrink: 0;
      }
      .slt-queue-bar {
        display: none; align-items: center; justify-content: space-between;
        background: #fff9db; border: 1px solid #fcc419; border-radius: 10px;
        padding: 6px 10px; font-size: 12px; font-weight: 600; color: #191919;
      }
      .slt-send-batch-btn {
        border: none; background: #fee500; color: #191919; font-weight: 800;
        font-size: 12px; padding: 5px 11px; border-radius: 7px; cursor: pointer;
      }
      .slt-kakao-input-bar { display: flex; align-items: center; gap: 8px; }
      .slt-plus-btn {
        width: 30px; height: 30px; border-radius: 50%; border: none;
        background: #f1f3f5; color: #495057; font-size: 20px; line-height: 1;
        display: flex; align-items: center; justify-content: center; flex-shrink: 0;
      }
      .slt-capsule {
        flex: 1; display: flex; align-items: center; background: #f1f3f5;
        border-radius: 20px; padding: 4px 6px 4px 13px; gap: 6px;
      }
      #slt-input {
        flex: 1; border: none; background: transparent; font-size: 13.5px; color: #191919; outline: none; min-width: 0;
      }
      #slt-input::placeholder { color: #adb5bd; }
      .slt-emoji-icon { color: #868e96; display: flex; align-items: center; flex-shrink: 0; }
      #slt-add-btn {
        border: none; border-radius: 14px; padding: 5px 11px;
        background: #fee500; color: #191919; font-weight: 800; font-size: 12px; cursor: pointer; flex-shrink: 0;
      }
    `;
    document.head.appendChild(style);
  }

  // ---------------------------------------------------------
  // 3) 인라인 카드 렌더링 (<talk> + [카톡] + iframe/srcdoc 포함 메타 추출)
  // ---------------------------------------------------------
  function buildCardHtml(sender, lines, cardTime, cardDate, showDateDivider) {
    const isMe = sender === "나";
    const rowsHtml = lines
      .map((line, idx) => `
        <div class="slt-inline-row">
          <div class="slt-inline-bubble">${escapeHtml(line)}</div>
          ${idx === lines.length - 1 && cardTime ? `<span class="slt-inline-time">${escapeHtml(cardTime)}</span>` : ""}
        </div>
      `)
      .join("");

    const dateHtml = showDateDivider && cardDate
      ? `<div class="slt-inline-date">${escapeHtml(cardDate)}</div>`
      : "";

    return `
      <div class="slt-inline-card" data-slt-parsed="1" data-sender="${escapeHtml(sender)}" data-time="${escapeHtml(cardTime || "")}" data-date="${escapeHtml(cardDate || "")}" onclick="window.__openUjooTalk && window.__openUjooTalk()">
        ${dateHtml}
        <div class="slt-inline-group ${isMe ? "is-me" : ""}">
          ${!isMe ? renderAvatarHtml(sender, "slt-inline-avatar") : ""}
          <div class="slt-inline-col">
            ${!isMe ? `<div class="slt-inline-name">${escapeHtml(sender)}</div>` : ""}
            ${rowsHtml}
          </div>
        </div>
      </div>
    `;
  }

  function getMessageElements() {
    const box = document.getElementById("messages");
    if (!box) return [];
    return Array.from(box.querySelectorAll(".bubble"));
  }

  function collectBubbleMetaSources(el) {
    const sources = [];
    // 1) iframe 내부(이미 위젯으로 렌더링된 경우) & srcdoc
    const iframes = Array.from(el.querySelectorAll("iframe"));
    for (const ifr of iframes) {
      const sd = ifr.getAttribute("srcdoc");
      if (sd) sources.push(decodeEntitiesDeep(sd));
      try {
        const body = ifr.contentDocument && ifr.contentDocument.body;
        if (body) {
          sources.push(body.innerText || body.textContent || "");
        }
      } catch (_) {}
    }
    // 2) 일반 텍스트 & HTML
    sources.push(el.textContent || "");
    sources.push(decodeEntitiesDeep(el.innerHTML || ""));
    return sources;
  }

  function captureBubbleMeta(el) {
    const sources = collectBubbleMetaSources(el);
    let fd = "";
    let ft = "";
    for (const src of sources) {
      if (!fd) fd = extractStoryDateFromText(src);
      if (!ft) ft = extractStoryTimeFromText(src);
      if (fd && ft) break;
    }
    if (fd) el.dataset.sltDate = fd;
    if (ft) el.dataset.sltTime = ft;
    return {
      date: el.dataset.sltDate || fd || "",
      time: el.dataset.sltTime || ft || ""
    };
  }

  function renderInlineCards() {
    scanAvatarFromDom();
    const defaultChar = detectCharacterName();
    let currentDate = "";
    let currentTime = "";

    for (const el of getMessageElements()) {
      const meta = captureBubbleMeta(el);
      const htmlRaw = el.innerHTML || "";

      const existingCards = Array.from(el.querySelectorAll(".slt-inline-card[data-slt-parsed='1']"));
      if (existingCards.length) {
        for (const card of existingCards) {
          if (meta.date && card.dataset.date !== meta.date) {
            card.dataset.date = meta.date;
          }
          if (meta.time && card.dataset.time !== meta.time) {
            card.dataset.time = meta.time;
            const timeEl = card.querySelector(".slt-inline-time");
            if (timeEl) timeEl.textContent = meta.time;
          }
        }
        const lastCard = existingCards[existingCards.length - 1];
        const dAttr = normalizeDateLabel(lastCard.dataset.date || "") || meta.date;
        const tAttr = (lastCard.dataset.time || "").trim() || meta.time;
        if (dAttr) currentDate = dAttr;
        if (tAttr) currentTime = tAttr;
        continue;
      }

      if (meta.date) currentDate = meta.date;
      if (meta.time) currentTime = meta.time;

      if (!htmlRaw.includes("&lt;talk") && !htmlRaw.includes("<talk") && !htmlRaw.includes("[카톡")) continue;

      let prevCardDate = currentDate;
      const replaced = htmlRaw
        .replace(
          /(?:<|&lt;)talk(?:\s+([^>]*?))?\s*(?:>|&gt;)([\s\S]*?)(?:<|&lt;)\/talk(?:>|&gt;)/gi,
          (_, rawAttrs, body) => {
            const attrs = parseTagAttrs((rawAttrs || "").replace(/&quot;/g, '"'));
            const sender = (attrs.sender || defaultChar).trim();
            const tagDate = normalizeDateLabel(attrs.date || attrs.day || "") || meta.date || currentDate;
            const tagTime = normalizeTimeLabel(attrs.time || "") || extractStoryTimeFromText(body) || meta.time || currentTime || "";
            if (tagDate) currentDate = tagDate;
            if (tagTime) currentTime = tagTime;

            const showDate = Boolean(tagDate && tagDate !== prevCardDate);
            if (tagDate) prevCardDate = tagDate;

            const lines = body
              .replace(/<br\s*\/?>/gi, "\n")
              .replace(/<[^>]+>/g, "")
              .split(/\n+|\|\|/)
              .map((v) => v.trim())
              .filter(Boolean);
            return lines.length ? buildCardHtml(sender, lines, tagTime, tagDate, showDate) : "";
          }
        )
        .replace(/\[카톡(?:\s*:\s*([^\]]+))?\]([\s\S]*?)\[\/카톡\]/gi, (_, s, body) => {
          const sender = (s || defaultChar).trim();
          const tagDate = meta.date || currentDate;
          const tagTime = extractStoryTimeFromText(body) || meta.time || currentTime || "";
          const showDate = Boolean(tagDate && tagDate !== prevCardDate);
          if (tagDate) prevCardDate = tagDate;
          if (tagTime) currentTime = tagTime;

          const lines = body
            .replace(/<br\s*\/?>/gi, "\n")
            .replace(/<[^>]+>/g, "")
            .split(/\n+|\|\|/)
            .map((v) => v.trim())
            .filter(Boolean);
          return lines.length ? buildCardHtml(sender, lines, tagTime, tagDate, showDate) : "";
        });

      if (replaced !== htmlRaw) el.innerHTML = replaced;
    }
    updateBadge();
  }

  function collectGroups() {
    syncRoomState();
    const groups = [];
    let runningDate = "";
    let runningTime = "";

    for (const el of getMessageElements()) {
      const meta = captureBubbleMeta(el);
      const cards = Array.from(el.querySelectorAll(".slt-inline-card"));

      if (!cards.length) {
        if (meta.date) runningDate = meta.date;
        if (meta.time) runningTime = meta.time;
        continue;
      }

      if (meta.date) runningDate = meta.date;
      if (meta.time) runningTime = meta.time;

      for (const card of cards) {
        const sender = card.dataset.sender || detectCharacterName();
        const isMe = sender === "나";
        const lines = Array.from(card.querySelectorAll(".slt-inline-bubble"))
          .map((b) => b.textContent.trim())
          .filter(Boolean);
        const cardDate = normalizeDateLabel(card.dataset.date || "");
        const cardTime = normalizeTimeLabel(card.dataset.time || card.querySelector(".slt-inline-time")?.textContent || "");

        const date = meta.date || cardDate || runningDate || "";
        const time = meta.time || cardTime || runningTime || "";

        if (date) runningDate = date;
        if (time) runningTime = time;

        if (lines.length) groups.push({ sender, isMe, lines, time, date });
      }
    }
    return groups;
  }

  function updateBadge() {
    syncRoomState();
    const badge = document.getElementById("ujoo-talk-badge");
    if (!badge) return;
    const incoming = collectGroups()
      .filter((g) => !g.isMe)
      .reduce((a, g) => a + g.lines.length, 0);
    if (incoming < lastReadCount) {
      lastReadCount = incoming;
      saveReadCount(activeRoomKey, lastReadCount);
    }
    const unread = Math.max(0, incoming - lastReadCount);
    badge.textContent = String(unread);
    badge.style.display = unread > 0 ? "block" : "none";
  }

  // ---------------------------------------------------------
  // 4) 카톡 팝업 모달
  // ---------------------------------------------------------
  function ensureModal() {
    if (document.getElementById("ujoo-talk-overlay")) return;
    const overlay = document.createElement("div");
    overlay.id = "ujoo-talk-overlay";
    overlay.innerHTML = `
      <div id="ujoo-talk-modal">
        <div class="slt-kakao-header">
          <div class="slt-kh-left">
            <button type="button" class="slt-kh-back" id="slt-close-btn" title="닫기">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M19 12H5"/><path d="M12 19l-7-7 7-7"/>
              </svg>
            </button>
            <span class="slt-kh-title" id="slt-room-title">카카오톡</span>
          </div>
          <div class="slt-kh-right">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/>
            </svg>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/>
            </svg>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/>
            </svg>
          </div>
        </div>
        <div class="slt-modal-body" id="slt-modal-body"></div>
        <div class="slt-modal-footer">
          <div class="slt-queue-bar" id="slt-queue-bar">
            <span id="slt-queue-count">보낼 카톡 0개 대기 중</span>
            <button type="button" class="slt-send-batch-btn" id="slt-send-batch-btn">채팅창에 추가하기 ✦</button>
          </div>
          <div class="slt-kakao-input-bar">
            <button type="button" class="slt-plus-btn" title="첨부">+</button>
            <div class="slt-capsule">
              <input type="text" id="slt-input" placeholder="메시지 입력" autocomplete="off" />
              <span class="slt-emoji-icon">
                <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
                  <circle cx="12" cy="12" r="10"/><path d="M8 14s1.5 2 4 2 4-2 4-2"/><line x1="9" y1="9" x2="9.01" y2="9"/><line x1="15" y1="9" x2="15.01" y2="9"/>
                </svg>
              </span>
              <button type="button" id="slt-add-btn">추가</button>
            </div>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);
    overlay.addEventListener("click", (e) => { if (e.target === overlay) closeModal(); });
    overlay.querySelector("#slt-close-btn").addEventListener("click", closeModal);

    const input = overlay.querySelector("#slt-input");
    const push = () => {
      const v = input.value.trim();
      if (!v) return;
      queuedMessages.push(v);
      input.value = "";
      renderModalBody();
      input.focus();
    };
    overlay.querySelector("#slt-add-btn").addEventListener("click", push);
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); push(); }
    });
    overlay.querySelector("#slt-send-batch-btn").addEventListener("click", sendQueuedMessages);
  }

  function renderModalBody() {
    syncRoomState();
    scanAvatarFromDom();
    const body = document.getElementById("slt-modal-body");
    const title = document.getElementById("slt-room-title");
    const qBar = document.getElementById("slt-queue-bar");
    const qCnt = document.getElementById("slt-queue-count");
    if (!body) return;
    if (title) title.textContent = detectCharacterName();

    const groups = collectGroups();
    lastReadCount = groups.filter((g) => !g.isMe).reduce((a, g) => a + g.lines.length, 0);
    saveReadCount(activeRoomKey, lastReadCount);
    updateBadge();

    body.innerHTML = "";
    if (!groups.length && !queuedMessages.length) {
      body.innerHTML = `
        <div class="slt-empty-notice">
          아직 주고받은 카톡이 없습니다.<br/><br/>
          아래 입력창에서 보낼 말을 여러 번 <b>[추가]</b>한 뒤<br/>
          <b>[채팅창에 추가하기 ✦]</b>를 누르면<br/>
          하단 입력창에 연속 카톡이 추가됩니다.
        </div>
      `;
    } else {
      let lastDate = "";
      let lastTime = "";
      for (const grp of groups) {
        if (grp.date && grp.date !== lastDate) {
          lastDate = grp.date;
          const d = document.createElement("div");
          d.className = "slt-date-divider";
          d.textContent = grp.date;
          body.appendChild(d);
        }
        const effectiveTime = grp.time || lastTime || "";
        if (effectiveTime) lastTime = effectiveTime;

        const gEl = document.createElement("div");
        gEl.className = `slt-msg-group ${grp.isMe ? "is-me" : ""}`;
        const rowsHtml = grp.lines
          .map((line, idx) => `
            <div class="slt-msg-bubble-row">
              <div class="slt-msg-bubble">${escapeHtml(line)}</div>
              ${idx === grp.lines.length - 1 && effectiveTime ? `<span class="slt-msg-time">${escapeHtml(effectiveTime)}</span>` : ""}
            </div>
          `)
          .join("");
        gEl.innerHTML = grp.isMe
          ? `<div class="slt-msg-col">${rowsHtml}</div>`
          : `${renderAvatarHtml(grp.sender, "slt-msg-avatar")}<div class="slt-msg-col"><div class="slt-msg-sender">${escapeHtml(grp.sender)}</div>${rowsHtml}</div>`;
        body.appendChild(gEl);
      }

      if (queuedMessages.length) {
        const q = document.createElement("div");
        q.className = "slt-msg-group is-me is-queued";
        const col = document.createElement("div");
        col.className = "slt-msg-col";
        queuedMessages.forEach((txt, idx) => {
          const row = document.createElement("div");
          row.className = "slt-msg-bubble-row";
          row.innerHTML = `<div class="slt-msg-bubble">${escapeHtml(txt)}</div><button type="button" class="slt-del-queue" title="삭제">✕</button>`;
          row.querySelector(".slt-del-queue").addEventListener("click", (e) => {
            e.stopPropagation();
            queuedMessages.splice(idx, 1);
            renderModalBody();
          });
          col.appendChild(row);
        });
        q.appendChild(col);
        body.appendChild(q);
      }
    }

    if (queuedMessages.length) {
      qBar.style.display = "flex";
      qCnt.textContent = `보낼 카톡 ${queuedMessages.length}개 대기 중`;
    } else {
      qBar.style.display = "none";
    }
    requestAnimationFrame(() => { body.scrollTop = body.scrollHeight; });
  }

  function sendQueuedMessages() {
    if (!queuedMessages.length) return;
    const packed = `<talk sender="나">${queuedMessages.join(" || ")}</talk>`;
    queuedMessages = [];
    closeModal();
    const ta = document.getElementById("composer") || document.querySelector("textarea");
    if (!ta) return;
    const next = ta.value.trim() ? `${ta.value.replace(/\s+$/, "")}\n${packed}` : packed;
    ta.value = next;
    ta.dispatchEvent(new Event("input", { bubbles: true }));
    ta.focus();
  }

  function openModal() {
    ensureModal();
    renderModalBody();
    const o = document.getElementById("ujoo-talk-overlay");
    if (o) o.style.display = "flex";
  }

  function closeModal() {
    const o = document.getElementById("ujoo-talk-overlay");
    if (o) o.style.display = "none";
  }

  window.__openUjooTalk = openModal;

  // ---------------------------------------------------------
  // 5) DOM 감싸기 없이 ≡ 버튼 좌표·스타일만 안전하게 추적
  // ---------------------------------------------------------
  let lastMenuBtn = null;

  function findMenuBtn() {
    const headBtn = Array.from(document.querySelectorAll(".chathead button, .chat-topless button, button")).find((b) => {
      if (b.id === "ujoo-talk-btn" || b.id === "ujoo-ghost-toggle-btn" || b.id === "ujoo-ghost-cfg-btn") return false;
      const t = (b.textContent || "").trim();
      const label = b.getAttribute("aria-label") || "";
      const r = b.getBoundingClientRect();
      return (t === "≡" || label.includes("메뉴")) && r.width > 0 && r.height > 0 && r.right >= window.innerWidth * 0.6;
    });
    if (headBtn) {
      lastMenuBtn = headBtn;
      return headBtn;
    }
    if (lastMenuBtn && document.contains(lastMenuBtn)) {
      const r = lastMenuBtn.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) return lastMenuBtn;
    }
    return null;
  }

  function applyStyle(talkBtn, menuBtn) {
    const mr = menuBtn.getBoundingClientRect();
    const cs = window.getComputedStyle(menuBtn);
    const gap = 8;

    const ghostBtn = document.getElementById("ujoo-ghost-toggle-btn");
    const cfgBtn = document.getElementById("ujoo-ghost-cfg-btn");
    const extraBtns =
      (ghostBtn && ghostBtn.style.display !== "none" ? 1 : 0) +
      (cfgBtn && cfgBtn.style.display !== "none" ? 1 : 0);

    talkBtn.style.setProperty("width", `${mr.width}px`, "important");
    talkBtn.style.setProperty("height", `${mr.height}px`, "important");
    talkBtn.style.setProperty("top", `${mr.top}px`, "important");
    talkBtn.style.setProperty("left", `${Math.max(8, mr.left - (mr.width + gap) * (1 + extraBtns))}px`, "important");
    talkBtn.style.setProperty("right", "auto", "important");
    talkBtn.style.setProperty("background", cs.backgroundColor, "important");
    talkBtn.style.setProperty("border", `${cs.borderTopWidth} ${cs.borderTopStyle} ${cs.borderTopColor}`, "important");
    talkBtn.style.setProperty("border-radius", cs.borderTopLeftRadius, "important");
    talkBtn.style.setProperty("color", cs.color, "important");
    talkBtn.style.setProperty("box-shadow", cs.boxShadow, "important");
  }

  function ensureBtn() {
    let btn = document.getElementById("ujoo-talk-btn");
    if (!btn) {
      btn = document.createElement("button");
      btn.id = "ujoo-talk-btn";
      btn.type = "button";
      btn.title = "카카오톡 열기";
      btn.innerHTML = `
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
          <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/>
        </svg>
        <span id="ujoo-talk-badge">0</span>
      `;
      btn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        openModal();
      });
      document.body.appendChild(btn);
    } else if (btn.parentElement !== document.body) {
      document.body.appendChild(btn);
    }
    return btn;
  }

  let rafId = null;
  let lastHeavy = 0;

  function tick(now) {
    injectStyles();
    const existing = document.getElementById("ujoo-talk-btn");

    if (!isChatViewOpen()) {
      if (existing) existing.remove();
    } else {
      const menuBtn = findMenuBtn();
      const btn = ensureBtn();
      if (menuBtn) {
        btn.style.setProperty("display", "inline-flex", "important");
        applyStyle(btn, menuBtn);
      } else {
        btn.style.setProperty("display", "inline-flex", "important");
        btn.style.setProperty("width", "38px", "important");
        btn.style.setProperty("height", "38px", "important");
        btn.style.setProperty("top", "10px", "important");
        btn.style.setProperty("left", "auto", "important");
        btn.style.setProperty("right", "58px", "important");
      }

      if (now - lastHeavy > 250) {
        lastHeavy = now;
        renderInlineCards();
        updateBadge();
      }
    }

    rafId = requestAnimationFrame(tick);
  }

  rafId = requestAnimationFrame(tick);

  window.__ujooTalkCleanup = () => {
    if (rafId !== null) cancelAnimationFrame(rafId);
    const wrap = document.getElementById("ujoo-talk-wrap");
    if (wrap && wrap.parentElement) {
      const menuBtn = wrap.querySelector("button:not(#ujoo-talk-btn)");
      if (menuBtn) wrap.parentElement.insertBefore(menuBtn, wrap);
      wrap.remove();
    }
    document.getElementById("ujoo-talk-btn")?.remove();
    document.getElementById("ujoo-talk-overlay")?.remove();
    document.getElementById("ujoo-talk-style")?.remove();
  };
})();
