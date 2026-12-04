// ================= 公共 Supabase 配置与基础工具 =================
const APP_ASSET_VERSION = "20261204";
const SUPABASE_ORIGIN = "https://cknyzylkpravkntgqcgf.supabase.co";
const SUPABASE_URL = `${SUPABASE_ORIGIN}/rest/v1`;
const SUPABASE_STORAGE_BUCKET = "shop-assets";
const PROOF_STORAGE_BUCKET = "payment-proofs";
const SUPABASE_KEY = "sb_publishable_doDI2rTQqOkngzzKMm08yw_mDWm_JWi";
const HEADERS = {
  "apikey": SUPABASE_KEY,
  "Content-Type": "application/json"
};

function escHtml(s) {
  return String(s || "").replace(/[&<>"']/g, c => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#39;"
  }[c]));
}

function safeHttpUrl(u) {
  const s = String(u || "").trim();
  return /^https?:\/\//i.test(s) ? s : "";
}

function getOrCreateClientToken() {
  const key = "ymg_client_token";
  try {
    let tok = localStorage.getItem(key);
    if (tok && tok.length >= 12) return tok;
    tok = "c_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 12);
    localStorage.setItem(key, tok);
    return tok;
  } catch (e) {
    return "c_" + Math.random().toString(36).slice(2, 14);
  }
}
